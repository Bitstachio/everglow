import { forwardRef, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  PhotoStatus,
  Prisma,
  ReportActorRole,
  ReportClosedReason,
  ReportEscalation,
  ReportHoldReason,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { deleteObjectsWithDerivatives } from "src/photos/photo-object-deletion";
import { PHOTO_HASH_TIMEOUT_MS } from "src/photos/photos.constants";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { CHILD_SAFETY_HOLD_DAYS, NOT_CHILD_SAFETY } from "../moderation.constants";
import { keepModeratorReports } from "../moderator-reports";
import { findReportedEventIds, lockEvents } from "../report-closure";
import { EscalatedReport, escalationAlertFields, escalationLogName, logEscalations } from "../report-escalation";
import { EvidenceService, EvidenceSnapshot } from "./evidence.service";

/** Copies removed per transaction: one linked report each, then one photo delete and one S3 batch. */
export const IDENTICAL_COPIES_CHUNK_SIZE = 100;

/** Removed images checked per query when looking for copies that were missed. */
const REMOVED_IMAGES_CHUNK_SIZE = 500;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The actioned reports whose image counts as removed, so that its identical
 * copies go with it (docs/moderation.md §7):
 * - any actioned intimate-image report, as the TAKE IT DOWN Act asks;
 * - a child-safety report whose image the platform removed: PHOTO_REMOVED,
 *   whatever the image was, or a photo that went with its uploader. Stricter,
 *   because a match is held and pages about the person who uploaded it: a
 *   report closed because its event was suspended or deleted, or because a
 *   member was removed, never judged an image.
 */
export const REMOVED_IMAGE_REPORTS: Prisma.ReportWhereInput = {
  status: ReportStatus.ACTIONED,
  OR: [
    { reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE },
    {
      reason: ReportReason.CHILD_SAFETY,
      closedByRole: ReportActorRole.PLATFORM,
      OR: [
        { closedReason: ReportClosedReason.PHOTO_REMOVED },
        { closedReason: ReportClosedReason.MEMBER_REMOVED, targetType: ReportTargetType.PHOTO },
      ],
    },
  ],
};

/** The escalation reason a copy's report carries, by the removed image's reason. */
const COPY_ESCALATION: Partial<Record<ReportReason, ReportEscalation>> = {
  [ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE]: ReportEscalation.INTIMATE_IMAGE,
  [ReportReason.CHILD_SAFETY]: ReportEscalation.CHILD_SAFETY,
};

/** An actioned report of a removed image, the one its identical copies are removed under. */
interface RemovedImage {
  id: string;
  reason: ReportReason;
  /** The staff member who removed it, or the account they had before there was a table for staff. */
  resolvedByStaffId: string | null;
  resolvedById: string | null;
  holdUntil: Date | null;
  holdReason: ReportHoldReason | null;
  evidence: { id: string; sha256: string | null; evidenceS3Key: string | null; objectS3Key: string | null } | null;
}

/** A copy's linked report, as its alert names it. A profile picture belongs to no event. */
type LinkedReport = { id: string; eventId: string | null };

/** What stands in a profile picture's report where others have their event's title. */
export const PROFILE_PICTURE_TITLE = "Profile picture";

/** What removing one cover or profile picture did: its own report, and the OPEN ones it settled or moved. */
interface RemovedDisplayImage {
  linked: LinkedReport;
  settled: string[];
  moved: EscalatedReport[];
}

/** A cover or profile picture whose saved hash is a removed image's. */
interface DisplayImage {
  s3Key: string;
  /** Whose it is, for the log. */
  owner: { eventId: string } | { userId: string };
  /** Saves the file's own hash, unless the image was replaced meanwhile. */
  correctHash: (actual: string) => Promise<unknown>;
  remove: (tx: Prisma.TransactionClient) => Promise<RemovedDisplayImage | null>;
}

/** What a copy's linked report is about, and what its evidence keeps. */
interface CopyTarget {
  eventId: string | null;
  eventTitle: string;
  targetType: ReportTargetType;
  photoId?: string;
  reportedUserId: string | null;
  snapshot: EvidenceSnapshot;
}

type Copy = {
  id: string;
  eventId: string;
  s3Key: string;
  contentType: string;
  sizeBytes: number;
  addedById: string | null;
  event: { title: string };
};

/**
 * Identical copies of a removed image (docs/moderation.md §7): an intimate
 * image, which the TAKE IT DOWN Act asks for reasonable efforts to remove, or
 * a child-safety image, which must not stay up anywhere once the platform has
 * removed it. Every photo, event cover and profile picture records the SHA-256
 * of its bytes at confirm, so when the platform actions such a report
 * (REMOVED_IMAGE_REPORTS), every one of them with the same hash goes with it,
 * and confirm refuses the same bytes for as long as the report is kept.
 *
 * Each copy is removed under its own report, linked to the removal by its
 * hash and its moderator: an ACTIONED platform report written in the same
 * transaction that deletes the photo row, with an evidence snapshot, so the
 * copy goes through `preserveBeforeDelete` like any reported photo, keeps the
 * hash for the refusal, and is purged on the same retention clock. A copy's
 * row is deleted rather than hidden: an actioned photo is gone for everyone,
 * from lists, counts and thumbnails alike, without a new hidden state for
 * `PhotoVisibilityService` to learn. A cover or profile picture is cleared
 * from its event or profile in the same way.
 *
 * A child-safety copy's report is held for a year from its own removal, so
 * its evidence copy is kept for NCMEC and Cybertip.ca, and it pages: whoever
 * uploaded the copy is someone the platform has to look at, and may have to
 * report.
 */
@Injectable()
export class IdenticalCopiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
    private readonly configService: ConfigService,
    // EvidenceService calls removeCopies from discardImages; this calls back
    // for snapshots and quarantine. Both live in EvidenceModule.
    @Inject(forwardRef(() => EvidenceService))
    private readonly evidenceService: EvidenceService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Which of these hashes are of a removed image (REMOVED_IMAGE_REPORTS: an
   * intimate image, or a child-safety image the platform removed), each with
   * the report that removed it: one closed within the retention window, or
   * still held. The hash lives exactly as long as the report. Confirm refuses
   * these bytes, and the hash backfill removes them as copies.
   */
  async findRemovedImages(hashes: string[], now: Date = new Date()): Promise<Map<string, string>> {
    const unique = [...new Set(hashes)];
    if (unique.length === 0) return new Map();

    const rows = await this.prisma.reportEvidence.findMany({
      where: { sha256: { in: unique }, report: this.stillRemoved(now) },
      select: { sha256: true, reportId: true },
    });

    const removed = new Map<string, string>();
    for (const row of rows) if (row.sha256 && !removed.has(row.sha256)) removed.set(row.sha256, row.reportId);
    return removed;
  }

  /** Reports of a removed image closed within the retention window, or still held. */
  private stillRemoved(now: Date): Prisma.ReportWhereInput {
    const retentionDays = this.configService.getOrThrow<number>("moderation.reportRetentionDays");
    const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
    return { AND: [REMOVED_IMAGE_REPORTS, { OR: [{ resolvedAt: { gte: cutoff } }, { holdUntil: { gt: now } }] }] };
  }

  /**
   * The removed images that still have a copy up, each by one report of it.
   * There should be none: a verdict, confirm and the hash backfill each remove
   * copies as they find them. But each tries once, so a removal that failed
   * there would leave the copy up for good. The daily evidence job asks here
   * and removes what is left.
   */
  async findReportsWithCopiesLeft(now: Date = new Date()): Promise<string[]> {
    const reportIds = new Map<string, string>();
    let after: string | undefined;
    for (;;) {
      const removed = await this.prisma.reportEvidence.findMany({
        where: { sha256: { not: null }, report: this.stillRemoved(now), ...(after ? { id: { gt: after } } : {}) },
        orderBy: { id: "asc" },
        take: REMOVED_IMAGES_CHUNK_SIZE,
        select: { id: true, sha256: true, reportId: true },
      });
      if (removed.length > 0) {
        const left = await this.hashesStillUp([...new Set(removed.map((row) => row.sha256!))]);
        for (const row of removed) {
          if (left.has(row.sha256) && !reportIds.has(row.sha256!)) reportIds.set(row.sha256!, row.reportId);
        }
      }
      if (removed.length < REMOVED_IMAGES_CHUNK_SIZE) return [...reportIds.values()];
      after = removed[removed.length - 1].id;
    }
  }

  /** Which of these hashes a READY photo, a cover or a profile picture has. */
  private async hashesStillUp(hashes: string[]): Promise<Set<string | null>> {
    const sha256 = { in: hashes };
    const [photos, covers, avatars] = await Promise.all([
      this.prisma.photo.findMany({
        where: { sha256, status: PhotoStatus.READY },
        distinct: ["sha256"],
        select: { sha256: true },
      }),
      this.prisma.event.findMany({
        where: { coverSha256: sha256, coverS3Key: { not: null } },
        distinct: ["coverSha256"],
        select: { coverSha256: true },
      }),
      this.prisma.userDetails.findMany({
        where: { avatarSha256: sha256, avatarS3Key: { not: null } },
        distinct: ["avatarSha256"],
        select: { avatarSha256: true },
      }),
    ]);
    return new Set([
      ...photos.map((photo) => photo.sha256),
      ...covers.map((event) => event.coverSha256),
      ...avatars.map((details) => details.avatarSha256),
    ]);
  }

  /**
   * For the reports among these whose image counts as removed
   * (REMOVED_IMAGE_REPORTS), removes every READY photo, event cover and
   * profile picture with the same hash.
   * Returns the ids of the reports this closed: the linked report of each
   * copy and any OPEN report on it, so the caller discards their evidence as
   * it does the original's (an intimate image's goes; a child-safety image's
   * stays for its hold). Other reports are left alone. A report whose hash is
   * unknown removes nothing.
   */
  async removeCopies(reportIds: string[], now: Date = new Date()): Promise<string[]> {
    if (reportIds.length === 0) return [];

    const removedImages: RemovedImage[] = await this.prisma.report.findMany({
      where: { AND: [{ id: { in: reportIds } }, REMOVED_IMAGE_REPORTS] },
      select: {
        id: true,
        reason: true,
        resolvedByStaffId: true,
        resolvedById: true,
        holdUntil: true,
        holdReason: true,
        evidence: { select: { id: true, sha256: true, evidenceS3Key: true, objectS3Key: true } },
      },
    });

    const closed: string[] = [];
    for (const removedImage of removedImages) {
      const sha256 = await this.hashOf(removedImage);
      if (!sha256) continue;
      closed.push(...(await this.removeCopiesOf(removedImage, sha256, now)));
    }
    return closed;
  }

  /**
   * The hash S3 computed while quarantining the image. Without one it is read
   * from the copy, or, when that copy failed and the original was kept for the
   * evidence job, from the original, and recorded on the snapshot so confirm
   * can refuse it too.
   */
  private async hashOf(removedImage: RemovedImage): Promise<string | null> {
    const { evidence } = removedImage;
    if (evidence?.sha256) return evidence.sha256;
    const storedKey = evidence?.evidenceS3Key ?? evidence?.objectS3Key;
    if (!evidence || !storedKey) return null;

    try {
      const sha256 = await this.s3Service.sha256OfObject(storedKey, { timeoutMs: PHOTO_HASH_TIMEOUT_MS });
      await this.prisma.reportEvidence.update({ where: { id: evidence.id }, data: { sha256 } });
      return sha256;
    } catch (error) {
      this.logger.error(
        { err: error as Error, event: "report.identical_copies.hash_failed", reportId: removedImage.id },
        "Removed image could not be hashed; its identical copies were not looked for",
      );
      return null;
    }
  }

  private async removeCopiesOf(removedImage: RemovedImage, sha256: string, now: Date): Promise<string[]> {
    const closed: string[] = [];
    let photos = 0;

    // Each round deletes the rows it found, so the next finds the rest.
    for (;;) {
      const found: Copy[] = await this.prisma.photo.findMany({
        where: { sha256, status: PhotoStatus.READY },
        orderBy: { id: "asc" },
        take: IDENTICAL_COPIES_CHUNK_SIZE,
        select: {
          id: true,
          eventId: true,
          s3Key: true,
          contentType: true,
          sizeBytes: true,
          addedById: true,
          event: { select: { title: true } },
        },
      });
      if (found.length === 0) break;

      const { copies, linked, settled, moved } = await this.prisma.$transaction((tx) =>
        this.removeRows(tx, removedImage, found, sha256, now),
      );
      closed.push(...linked.map((report) => report.id), ...settled);
      this.alertOnChildSafetyCopies(removedImage, linked);
      logEscalations(this.logger, moved, ReportEscalation.TARGET_IS_MODERATOR, { reportId: removedImage.id });
      if (copies.length > 0) {
        await this.deleteObjects(
          copies.map((copy) => copy.s3Key),
          removedImage.id,
        );
      }
      photos += copies.length;
      if (found.length < IDENTICAL_COPIES_CHUNK_SIZE) break;
    }

    const covers = await this.removeCovers(removedImage, sha256, now);
    const avatars = await this.removeAvatars(removedImage, sha256, now);
    closed.push(...covers.closed, ...avatars.closed);

    this.logger.info(
      {
        event: "report.identical_copies_removed",
        reportId: removedImage.id,
        reason: removedImage.reason,
        count: photos + covers.count + avatars.count,
        covers: covers.count,
        avatars: avatars.count,
        audit: true,
      },
      "Identical copies of a removed image removed",
    );
    return closed;
  }

  /**
   * One linked, already-actioned report per copy, with its snapshot; the
   * copies' OPEN reports close as the platform's verdict, except the
   * child-safety ones when the image was removed for another reason
   * (NOT_CHILD_SAFETY) and those about a moderator (keepModeratorReports); then
   * the rows go, which hides every copy at once. It takes turns with the
   * verdicts in the copies' events, then locks those events and the photo rows,
   * each in id order: two removals of the same image (a verdict, confirm, the
   * backfill, the evidence job) would otherwise deadlock, or write a report for
   * a photo the other just deleted. The second one finds them gone and does
   * nothing.
   */
  private async removeRows(
    tx: Prisma.TransactionClient,
    removedImage: RemovedImage,
    found: Copy[],
    sha256: string,
    now: Date,
  ): Promise<{ copies: Copy[]; linked: LinkedReport[]; settled: string[]; moved: EscalatedReport[] }> {
    const eventIds = found.map((copy) => copy.eventId);
    await lockEvents(tx, { reports: eventIds });
    // Before their photos, as a delete of an event takes them. The linked reports need the events anyway.
    await tx.$executeRaw`SELECT 1 FROM "Event" WHERE "id" = ANY (${eventIds}::uuid[]) ORDER BY "id" FOR KEY SHARE`;
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Photo"
      WHERE "id" IN (${Prisma.join(found.map((copy) => Prisma.sql`${copy.id}::uuid`))})
      ORDER BY "id"
      FOR UPDATE`;
    const present = new Set(locked.map((row) => row.id));
    const copies = found.filter((copy) => present.has(copy.id));
    if (copies.length === 0) return { copies, linked: [], settled: [], moved: [] };

    const linked: LinkedReport[] = [];
    for (const copy of copies) {
      linked.push(
        await this.writeLinkedReport(tx, removedImage, sha256, now, {
          eventId: copy.eventId,
          eventTitle: copy.event.title,
          targetType: ReportTargetType.PHOTO,
          photoId: copy.id,
          reportedUserId: copy.addedById,
          snapshot: {
            objectS3Key: copy.s3Key,
            contentType: copy.contentType,
            sizeBytes: copy.sizeBytes,
            subjectUserId: copy.addedById,
          },
        }),
      );
    }

    const copyIds = copies.map((copy) => copy.id);
    const others = await keepModeratorReports(tx, {
      photoId: { in: copyIds },
      status: ReportStatus.OPEN,
      ...(removedImage.reason === ReportReason.CHILD_SAFETY ? {} : NOT_CHILD_SAFETY),
    });
    const settled = await tx.report.updateManyAndReturn({
      where: others.settled,
      data: this.closureOf(removedImage, now),
      select: { id: true },
    });
    await tx.photo.deleteMany({ where: { id: { in: copyIds } } });

    return { copies, linked, settled: settled.map((report) => report.id), moved: others.moved };
  }

  /** How a copy's report closes, and any OPEN report settled with it: as the platform's verdict on the image. */
  private closureOf(removedImage: RemovedImage, now: Date) {
    return {
      status: ReportStatus.ACTIONED,
      closedReason: ReportClosedReason.PHOTO_REMOVED,
      closedByRole: ReportActorRole.PLATFORM,
      resolvedByStaffId: removedImage.resolvedByStaffId,
      resolvedById: removedImage.resolvedById,
      resolvedAt: now,
    };
  }

  /** The already-actioned report a copy is removed under, with its snapshot and the hash. */
  private async writeLinkedReport(
    tx: Prisma.TransactionClient,
    removedImage: RemovedImage,
    sha256: string,
    now: Date,
    { snapshot, ...target }: CopyTarget,
  ): Promise<LinkedReport> {
    const escalation = COPY_ESCALATION[removedImage.reason];
    const report = await tx.report.create({
      data: {
        ...target,
        reporterId: null,
        reason: removedImage.reason,
        queue: ReportQueue.PLATFORM,
        escalationReasons: escalation ? [escalation] : [],
        escalatedAt: now,
        ...this.copyHold(removedImage, now),
        ...this.closureOf(removedImage, now),
      },
      select: { id: true },
    });
    await this.evidenceService.writeSnapshot(tx, report.id, snapshot);
    await tx.reportEvidence.update({ where: { reportId: report.id }, data: { sha256 } });
    return { id: report.id, eventId: target.eventId };
  }

  /** The event covers with the same hash: each leaves its event under a linked report about that event. */
  private async removeCovers(removedImage: RemovedImage, sha256: string, now: Date) {
    const events = await this.prisma.event.findMany({
      where: { coverSha256: sha256, coverS3Key: { not: null } },
      orderBy: { id: "asc" },
      select: { id: true, title: true, coverS3Key: true, coverUpdatedById: true },
    });
    return this.removeDisplayImages(
      removedImage,
      sha256,
      events.map((event) => ({
        s3Key: event.coverS3Key!,
        owner: { eventId: event.id },
        // In SQL, so that `updatedAt`, which the app is sent, doesn't change for a hash.
        correctHash: (actual) => this.prisma.$executeRaw`
          UPDATE "Event" SET "coverSha256" = ${actual}
          WHERE "id" = ${event.id}::uuid AND "coverS3Key" = ${event.coverS3Key} AND "coverSha256" = ${sha256}`,
        remove: async (tx) => {
          // An organizer who leaves now is remembered on the report, as when one is filed (docs/moderation.md §8).
          await lockEvents(tx, { organizers: [event.id], reports: [event.id] });
          const { count } = await tx.event.updateMany({
            where: { id: event.id, coverS3Key: event.coverS3Key, coverSha256: sha256 },
            data: { coverS3Key: null, coverSha256: null, coverUpdatedById: null },
          });
          if (count === 0) return null;

          const linked = await this.writeLinkedReport(tx, removedImage, sha256, now, {
            eventId: event.id,
            eventTitle: event.title,
            targetType: ReportTargetType.EVENT,
            reportedUserId: null,
            snapshot: { objectS3Key: event.coverS3Key, subjectUserId: event.coverUpdatedById },
          });
          // As the verdict on a cover: only the intimate-image reports on this
          // very cover. The others may be about the event itself (§4).
          if (removedImage.reason !== ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE) {
            return { linked, settled: [], moved: [] };
          }
          const others = await keepModeratorReports(tx, {
            eventId: event.id,
            targetType: ReportTargetType.EVENT,
            status: ReportStatus.OPEN,
            reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
            evidence: { is: { objectS3Key: event.coverS3Key } },
          });
          const settled = await tx.report.updateManyAndReturn({
            where: others.settled,
            data: this.closureOf(removedImage, now),
            select: { id: true },
          });
          return { linked, settled: settled.map((report) => report.id), moved: others.moved };
        },
      })),
    );
  }

  /** The profile pictures with the same hash: each leaves its profile under a linked report about that person. */
  private async removeAvatars(removedImage: RemovedImage, sha256: string, now: Date) {
    const profiles = await this.prisma.userDetails.findMany({
      where: { avatarSha256: sha256, avatarS3Key: { not: null } },
      orderBy: { userId: "asc" },
      select: { userId: true, avatarS3Key: true },
    });
    return this.removeDisplayImages(
      removedImage,
      sha256,
      profiles.map(({ userId, avatarS3Key }) => ({
        s3Key: avatarS3Key!,
        owner: { userId },
        correctHash: (actual) => this.prisma.$executeRaw`
          UPDATE "UserDetails" SET "avatarSha256" = ${actual}
          WHERE "userId" = ${userId}::uuid AND "avatarS3Key" = ${avatarS3Key} AND "avatarSha256" = ${sha256}`,
        remove: async (tx) => {
          // Only the intimate-image reports on this very picture, in every event, as the verdict on it
          // (ReportsService.settledOnPicture). The others may be about the person.
          const onPicture = {
            targetType: ReportTargetType.MEMBER,
            status: ReportStatus.OPEN,
            reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
            evidence: { is: { objectS3Key: avatarS3Key } },
          };
          const settles = removedImage.reason === ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE;
          if (settles) await lockEvents(tx, { reports: await findReportedEventIds(tx, onPicture) });
          // Before the profile, as a delete of the account takes them. The linked report needs the account anyway.
          await tx.$executeRaw`SELECT 1 FROM "User" WHERE "id" = ${userId}::uuid FOR KEY SHARE`;
          const { count } = await tx.userDetails.updateMany({
            where: { userId, avatarS3Key, avatarSha256: sha256 },
            data: { avatarS3Key: null, avatarSha256: null },
          });
          if (count === 0) return null;

          const linked = await this.writeLinkedReport(tx, removedImage, sha256, now, {
            eventId: null,
            eventTitle: PROFILE_PICTURE_TITLE,
            targetType: ReportTargetType.MEMBER,
            reportedUserId: userId,
            snapshot: { objectS3Key: avatarS3Key, subjectUserId: userId },
          });
          if (!settles) return { linked, settled: [], moved: [] };

          const others = await keepModeratorReports(tx, onPicture);
          const settled = await tx.report.updateManyAndReturn({
            where: others.settled,
            data: this.closureOf(removedImage, now),
            select: { id: true },
          });
          return { linked, settled: settled.map((report) => report.id), moved: others.moved };
        },
      })),
    );
  }

  /**
   * One transaction per image, then its object, as for photos. `remove` finds
   * the image by the key and hash that were read, so one that was replaced or
   * removed meanwhile answers null and nothing is written about it.
   *
   * The saved hash only finds the candidates: its own file is what says that
   * an image is a copy (isTheSameImage).
   */
  private async removeDisplayImages(
    removedImage: RemovedImage,
    sha256: string,
    images: DisplayImage[],
  ): Promise<{ count: number; closed: string[] }> {
    const closed: string[] = [];
    let count = 0;
    for (const image of images) {
      if (!(await this.isTheSameImage(removedImage, sha256, image))) continue;
      const removed = await this.prisma.$transaction((tx) => image.remove(tx));
      if (!removed) continue;
      count += 1;
      closed.push(removed.linked.id, ...removed.settled);
      this.alertOnChildSafetyCopies(removedImage, [removed.linked]);
      logEscalations(this.logger, removed.moved, ReportEscalation.TARGET_IS_MODERATOR, { reportId: removedImage.id });
      await this.deleteObjects([image.s3Key], removedImage.id);
    }
    return { count, closed };
  }

  /**
   * Whether the file has this hash now. The saved one can be of an earlier
   * image: a server version from before the hash was saved writes the key
   * alone. Then the right hash is saved and the image stays; should that one
   * be of a removed image too, the daily evidence job finds it. A file that
   * can't be read stays as well, for the next run of that job.
   */
  private async isTheSameImage(removedImage: RemovedImage, sha256: string, image: DisplayImage): Promise<boolean> {
    let actual: string;
    try {
      actual = await this.s3Service.sha256OfObject(image.s3Key, { timeoutMs: PHOTO_HASH_TIMEOUT_MS });
    } catch (error) {
      this.logger.error(
        {
          err: error as Error,
          event: "report.identical_copies.check_failed",
          reportId: removedImage.id,
          ...image.owner,
        },
        "Cover or profile picture could not be read, so it was not removed as a copy; the evidence job tries again",
      );
      return false;
    }
    if (actual === sha256) return true;

    await image.correctHash(actual);
    this.logger.info(
      { event: "report.identical_copies.hash_corrected", reportId: removedImage.id, ...image.owner },
      "Cover or profile picture had the hash of an earlier image; saved its own and kept it",
    );
    return false;
  }

  /**
   * The hold a copy's report gets. A child-safety copy is held a year from
   * now, or for as long as the removed image is held if that is longer, so
   * its evidence copy outlives the copy for the authorities
   * (docs/moderation.md §7). Any other copy shares the removed image's hold
   * (law enforcement, child safety, legal advice).
   */
  private copyHold(
    removedImage: RemovedImage,
    now: Date,
  ): { holdUntil: Date | null; holdReason: ReportHoldReason | null } {
    if (removedImage.reason !== ReportReason.CHILD_SAFETY) {
      return { holdUntil: removedImage.holdUntil, holdReason: removedImage.holdReason };
    }
    const floor = new Date(now.getTime() + CHILD_SAFETY_HOLD_DAYS * DAY_MS);
    if (removedImage.holdUntil && removedImage.holdUntil > floor) {
      return {
        holdUntil: removedImage.holdUntil,
        holdReason: removedImage.holdReason ?? ReportHoldReason.CHILD_SAFETY,
      };
    }
    return { holdUntil: floor, holdReason: ReportHoldReason.CHILD_SAFETY };
  }

  /**
   * One `report.escalated` page per child-safety copy, as for any new
   * child-safety report (docs/moderation.md §9): whoever uploaded it is
   * someone the platform has to look at, and may have to report to NCMEC or
   * Cybertip.ca. The copy is already removed; the decision about its
   * uploader is still open. Logged once the transaction has committed.
   */
  private alertOnChildSafetyCopies(removedImage: RemovedImage, linked: LinkedReport[]): void {
    if (removedImage.reason !== ReportReason.CHILD_SAFETY) return;
    const escalationReasons = [escalationLogName(ReportEscalation.CHILD_SAFETY)];
    for (const report of linked) {
      this.logger.warn(
        escalationAlertFields(
          { id: report.id, eventId: report.eventId, reason: removedImage.reason, queue: ReportQueue.PLATFORM },
          escalationReasons,
        ),
        "Identical copy of a removed child-safety image needs platform attention",
      );
    }
  }

  /**
   * Best effort, like a verdict's photo delete: the rows are gone, so what is
   * left is storage, which the orphan reconciler also covers. Each copy is
   * quarantined under its linked report first.
   */
  private async deleteObjects(keys: string[], reportId: string): Promise<void> {
    try {
      const { deletable } = await this.evidenceService.preserveBeforeDelete(keys);
      const outcome = await deleteObjectsWithDerivatives(this.s3Service, deletable);
      if (outcome.failed.length === 0) return;
      this.logger.warn(
        { event: "report.identical_copies.objects_retained", reportId, failed: outcome.failed.length },
        "Some identical copies' objects could not be deleted; the orphan reconciler will reclaim them",
      );
    } catch (error) {
      this.logger.warn(
        { err: error as Error, event: "report.identical_copies.objects_retained", reportId, failed: keys.length },
        "Identical copies' objects could not be deleted; the orphan reconciler will reclaim them",
      );
    }
  }
}
