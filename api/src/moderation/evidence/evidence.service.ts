import { forwardRef, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  Prisma,
  Report,
  ReportActorRole,
  ReportClosedReason,
  ReportEvidence,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS, ALERT_SEVERITY } from "src/common/logging/alert-events.constants";
import { deleteObjectWithDerivatives } from "src/photos/photo-object-deletion";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service, S3SourceGoneError } from "src/sdk/aws/s3/s3.service";
import { STALE_REPORT_SAMPLE_SIZE } from "../moderation.constants";
import { OPEN_REPORT_REMINDER_DAYS, daysBefore } from "../report-deadlines";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Why the ceiling closes a report: what of its target is gone. */
const TARGET_GONE_CLOSED_REASON: Record<ReportTargetType, ReportClosedReason> = {
  PHOTO: ReportClosedReason.PHOTO_DELETED,
  MEMBER: ReportClosedReason.ACCOUNT_DELETED,
  EVENT: ReportClosedReason.EVENT_DELETED,
};
import { buildEvidenceS3Key, FAILED_EVIDENCE_COPIES } from "./evidence.constants";
import { SUBJECT_USERNAME_HOLD_REASONS } from "./subject-username";
import { IdenticalCopiesService } from "./identical-copies.service";

// Long enough for S3 to delete a batch of objects while the reports they belong to are locked.
const LOCKED_DELETE_TIMEOUT_MS = 60_000;

/** Locks the reports until the transaction ends, so a hold can't be set on one while its evidence is deleted. */
const lockReports = async (tx: Prisma.TransactionClient, reportIds: string[]): Promise<void> => {
  await tx.$queryRaw`SELECT 1 FROM "Report" WHERE "id" = ANY(${reportIds}::uuid[]) ORDER BY "id" FOR UPDATE`;
};

/** What a new report was about, as written to its ReportEvidence row. */
export interface EvidenceSnapshot {
  objectS3Key?: string | null;
  contentType?: string | null;
  sizeBytes?: number | null;
  subjectUserId?: string | null;
}

/** Which of the keys a delete path may now delete, and which it must keep. */
export interface PreservedKeys {
  deletable: string[];
  /** Keys whose evidence copy failed: the original stays, and the daily job retries the copy. */
  retained: string[];
}

export interface EvidenceJobResult {
  /** Failed copies retried this run, and how many now have their copy. */
  retried: number;
  quarantined: number;
  /** Closed reports past the retention window, deleted with their evidence. */
  purgedReports: number;
  /** Evidence copies their rows named. One that no row named is deleted too, but S3 doesn't say whether it was there. */
  purgedObjects: number;
  /** Reports whose evidence objects could not be deleted; the next run retries them. */
  purgeFailed: number;
  /**
   * OPEN reports filed more than OPEN_REPORT_REMINDER_DAYS (7) days ago. The
   * purge never touches them; the stale check reminds about them weekly.
   */
  openOlderThanDays: number;
  /** Holds that ran out in the day before this run, announced in `report.hold.lapsed`. */
  holdsLapsed: number;
  /** OPEN reports past the retention window whose target is gone, closed as TARGET_GONE (the ceiling). */
  closedTargetGone: number;
}

type QuarantineCandidate = { id: string; reportId: string; objectS3Key: string | null };

/** What became of an evidence copy: made (or no longer wanted), to be tried again, or impossible as the original is gone. */
type QuarantineOutcome = "done" | "failed" | "gone";

type EvidenceImage = Pick<ReportEvidence, "id" | "reportId" | "evidenceS3Key" | "objectS3Key" | "sha256">;

const EVIDENCE_IMAGE = {
  id: true,
  reportId: true,
  evidenceS3Key: true,
  objectS3Key: true,
  sha256: true,
} satisfies Prisma.ReportEvidenceSelect;

/** The reports whose image was removed as an intimate one: of that image, only the hash and the metadata are kept. */
const REMOVED_INTIMATE_IMAGE = {
  reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
  status: ReportStatus.ACTIONED,
} satisfies Prisma.ReportWhereInput;

type EvidenceKeys = Pick<ReportEvidence, "reportId" | "evidenceS3Key" | "objectS3Key">;

/**
 * Where the evidence copy of a report is, or would be. A row that names only
 * the original can have a copy too: it was made and the update of the row
 * failed. Its key follows from the report and the original.
 */
const copyKeyOf = ({ reportId, evidenceS3Key, objectS3Key }: EvidenceKeys): string | null =>
  evidenceS3Key ?? (objectS3Key ? buildEvidenceS3Key(reportId, objectS3Key) : null);

/** Whether a report keeps its copy of a removed intimate image: under a running hold, or for a child-safety case. */
const keepsItsCopy = (report: Pick<Report, "reason" | "holdUntil">, now: Date): boolean =>
  report.reason === ReportReason.CHILD_SAFETY || (report.holdUntil !== null && report.holdUntil >= now);

/**
 * Keeps what was reported (docs/moderation.md §7). A report's snapshot is
 * written when it is filed; before any path deletes a reported object, the
 * object is copied to `evidence/{reportId}/…`, so deleting a photo never
 * erases what a report was about. The copies live as long as their report,
 * and the daily evidence job deletes both once the retention window has
 * passed, unless the platform holds the report.
 */
@Injectable()
export class EvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
    @Inject(forwardRef(() => IdenticalCopiesService))
    private readonly identicalCopiesService: IdenticalCopiesService,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Writes the snapshot of a report that was just created, in the caller's
   * transaction. The subject's username is copied now, since nothing would
   * say who they were once their account is gone.
   */
  async writeSnapshot(tx: Prisma.TransactionClient, reportId: string, snapshot: EvidenceSnapshot): Promise<void> {
    const subject = snapshot.subjectUserId
      ? await tx.userDetails.findUnique({ where: { userId: snapshot.subjectUserId }, select: { username: true } })
      : null;

    await tx.reportEvidence.create({
      data: {
        reportId,
        objectS3Key: snapshot.objectS3Key ?? null,
        contentType: snapshot.contentType ?? null,
        sizeBytes: snapshot.sizeBytes ?? null,
        subjectUserId: snapshot.subjectUserId ?? null,
        subjectUsername: subject?.username ?? null,
      },
    });
  }

  /**
   * Call before deleting objects from S3. Copies every reported one that has
   * no evidence copy yet, and says which keys may be deleted. A key whose copy
   * failed must be kept: it stays an object no row points at, the orphan
   * reconciler leaves it alone (findKeysAwaitingQuarantine), and the daily job
   * retries the copy. One that is gone from storage already has nothing left
   * to keep, so its derived copies may go. Never throws.
   */
  async preserveBeforeDelete(keys: string[]): Promise<PreservedKeys> {
    if (keys.length === 0) return { deletable: [], retained: [] };

    let candidates: QuarantineCandidate[];
    try {
      candidates = await this.prisma.reportEvidence.findMany({
        where: { objectS3Key: { in: keys }, evidenceS3Key: null },
        select: { id: true, reportId: true, objectS3Key: true },
      });
    } catch (error) {
      // Without the lookup nothing says which keys are evidence: keep them all.
      this.logger.error(
        { err: error as Error, event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED, keys: keys.length },
        "Evidence lookup failed; keeping every object of this delete",
      );
      return { deletable: [], retained: keys };
    }

    const retained = new Set<string>();
    for (const candidate of candidates) {
      if ((await this.quarantine(candidate)) === "failed") retained.add(candidate.objectS3Key!);
    }

    return { deletable: keys.filter((key) => !retained.has(key)), retained: [...retained] };
  }

  /**
   * For the images of these reports that were removed as intimate ones:
   * deletes every evidence copy of them and forgets the objects they came
   * from, keeping the hash and the metadata. Keeping a copy would undo the
   * removal the person asked for (docs/moderation.md §7), so it goes from
   * every report about that image, whatever its reason, its event or its
   * status: the same object, or the same hash. Only a running hold and a
   * child-safety report keep theirs (keepsItsCopy).
   *
   * A copy that can't be deleted stays referenced, and the daily evidence job
   * tries again. So does an image with no hash yet (S3 was down at the
   * verdict): the hash is what finds its identical copies and refuses the same
   * bytes later, so it comes first.
   */
  async discardImages(reportIds: string[], now: Date = new Date()): Promise<void> {
    if (reportIds.length === 0) return;
    // Identical photos, covers and profile pictures go too, each under a linked report whose evidence is discarded below (EV-201).
    reportIds = [...reportIds, ...(await this.identicalCopiesService.removeCopies(reportIds, now))];

    const removed: EvidenceImage[] = [];
    for (const image of await this.findRemovedIntimateImages(reportIds)) {
      try {
        if (!(await this.isWaitingForItsHash(image, now))) removed.push(image);
      } catch (error) {
        this.logDiscardFailed(error, image.reportId);
      }
    }
    if (removed.length === 0) return;

    const hashByKey = new Map(
      removed.flatMap((image) => (image.objectS3Key ? [[image.objectS3Key, image.sha256]] : [])),
    );
    const kept = await this.prisma.reportEvidence.findMany({
      where: {
        AND: [
          { OR: [{ evidenceS3Key: { not: null } }, { objectS3Key: { not: null } }] },
          {
            OR: [
              { id: { in: removed.map((image) => image.id) } },
              { sha256: { in: removed.flatMap((image) => image.sha256 ?? []) } },
              { objectS3Key: { in: [...hashByKey.keys()] } },
            ],
          },
        ],
      },
      select: EVIDENCE_IMAGE,
    });
    for (const row of kept) {
      try {
        // A report that keeps its copy for now is found by the hash once it no longer may.
        const sha256 = row.sha256 ?? (row.objectS3Key && hashByKey.get(row.objectS3Key));
        if (!row.sha256 && sha256) {
          await this.prisma.reportEvidence.updateMany({ where: { id: row.id }, data: { sha256 } });
        }
        await this.discardImage(row, now);
      } catch (error) {
        this.logDiscardFailed(error, row.reportId);
      }
    }
  }

  /** The removed intimate images that these reports are about, each by the evidence of every report that removed it. */
  private async findRemovedIntimateImages(reportIds: string[]): Promise<EvidenceImage[]> {
    const reported = await this.prisma.reportEvidence.findMany({
      where: { reportId: { in: reportIds } },
      select: { sha256: true, objectS3Key: true },
    });
    return this.prisma.reportEvidence.findMany({
      where: {
        report: REMOVED_INTIMATE_IMAGE,
        OR: [
          { reportId: { in: reportIds } },
          { sha256: { in: reported.flatMap((image) => image.sha256 ?? []) } },
          { objectS3Key: { in: reported.flatMap((image) => image.objectS3Key ?? []) } },
        ],
      },
      select: EVIDENCE_IMAGE,
    });
  }

  /**
   * Removes everything that has one of these hashes when the image was removed
   * before (IdenticalCopiesService), and says how many of the images were.
   */
  async removeKnownImages(hashes: string[], now: Date = new Date()): Promise<number> {
    const removed = await this.identicalCopiesService.findRemovedImages(hashes, now);
    if (removed.size === 0) return 0;

    const closed = await this.identicalCopiesService.removeCopies([...new Set(removed.values())], now);
    await this.discardImages(closed, now);
    return removed.size;
  }

  /** Deletes one report's copy of a removed intimate image, unless the report keeps it. */
  private async discardImage({ id, reportId }: EvidenceImage, now: Date): Promise<void> {
    const discarded = await this.prisma.$transaction(
      async (tx) => {
        // A hold set before this keeps the copy; one that comes now waits and sees it gone.
        await lockReports(tx, [reportId]);
        // quarantine doesn't: a copy it makes meanwhile waits here to record its key, then finds the image discarded.
        await tx.$queryRaw`SELECT 1 FROM "ReportEvidence" WHERE "id" = ${id}::uuid FOR UPDATE`;
        const evidence = await tx.reportEvidence.findUnique({ where: { id }, include: { report: true } });
        if (!evidence || keepsItsCopy(evidence.report, now)) return null;
        const copyDeleted = await this.deleteCopy(evidence);
        // Without its key the original no longer counts as needed, so a copy that failed is never retried.
        await tx.reportEvidence.update({
          where: { id },
          data: { evidenceS3Key: null, objectS3Key: null, quarantineFailedAt: null },
        });
        return { ...evidence, copyDeleted };
      },
      { timeout: LOCKED_DELETE_TIMEOUT_MS },
    );
    if (!discarded) return;
    // With no copy made, the original may be all there is, kept for this report.
    if (!discarded.evidenceS3Key && discarded.objectS3Key) await this.deleteUnusedOriginal(discarded.objectS3Key);
    this.logger.info(
      { event: "report.evidence.discarded", reportId, copyDeleted: discarded.copyDeleted, audit: true },
      discarded.copyDeleted
        ? "Intimate image's evidence copy deleted; its hash is kept"
        : "Evidence cleared, there was no copy to delete; its hash is kept",
    );
  }

  /** Deletes the evidence copy of a report, one its row doesn't name included, and says whether there was one. */
  private async deleteCopy(evidence: EvidenceKeys): Promise<boolean> {
    const key = copyKeyOf(evidence);
    if (!key || (!evidence.evidenceS3Key && !(await this.s3Service.headObject(key)).exists)) return false;
    await this.s3Service.deleteObject(key);
    return true;
  }

  private logDiscardFailed(error: unknown, reportId: string): void {
    this.logger.error(
      { err: error as Error, event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED, reportId },
      "Intimate image's evidence copy could not be deleted",
    );
  }

  /**
   * Whether a removed image is stored but has no hash, after removeCopies just
   * tried to read it. An original without a copy is marked for the job's copy
   * retry, which records the hash. An image that is gone for good has nothing
   * left to hash, so it waits for nothing.
   */
  private async isWaitingForItsHash(row: EvidenceImage, now: Date): Promise<boolean> {
    const storedKey = row.evidenceS3Key ?? row.objectS3Key;
    if (row.sha256 || !storedKey) return false;

    const { exists } = await this.s3Service.headObject(storedKey).catch(() => ({ exists: true }));
    if (!exists) {
      this.logger.warn(
        { event: "report.evidence.hash_lost", reportId: row.reportId, audit: true },
        "Removed intimate image is gone from storage and was never hashed; its identical copies can't be found",
      );
      return false;
    }
    if (!row.evidenceS3Key) {
      await this.prisma.reportEvidence.update({ where: { id: row.id }, data: { quarantineFailedAt: now } });
    }
    this.logger.error(
      { event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED, reportId: row.reportId },
      "Removed intimate image has no hash yet; keeping it until the daily evidence job can hash it",
    );
    return true;
  }

  /**
   * The subset of `keys` that a report's evidence still needs as the
   * original: its copy failed, or hasn't been made yet. For the orphan
   * sources, so the reconciler never deletes an object that is all a report
   * has left.
   */
  async findKeysAwaitingQuarantine(keys: string[]): Promise<string[]> {
    if (keys.length === 0) return [];

    const rows = await this.prisma.reportEvidence.findMany({
      where: { objectS3Key: { in: keys }, evidenceS3Key: null },
      select: { objectS3Key: true },
    });
    return rows.flatMap((row) => (row.objectS3Key ? [row.objectS3Key] : []));
  }

  /**
   * The daily evidence job: retry failed copies, remove identical copies that
   * were missed and evidence that should be gone, then purge what is past the
   * retention window.
   */
  async runEvidenceJob(now: Date = new Date()): Promise<EvidenceJobResult> {
    const batchSize = this.configService.getOrThrow<number>("moderation.evidenceJobBatchSize");
    const result: EvidenceJobResult = {
      retried: 0,
      quarantined: 0,
      purgedReports: 0,
      purgedObjects: 0,
      purgeFailed: 0,
      openOlderThanDays: 0,
      holdsLapsed: 0,
      closedTargetGone: 0,
    };

    await this.retryFailedCopies(batchSize, result);
    await this.removeMissedCopies(now);
    result.holdsLapsed = await this.reportLapsedHolds(now);
    await this.discardLeftImages(now);
    result.closedTargetGone = await this.closeAbandonedOpenReports(now, batchSize);
    await this.purgeExpired(now, batchSize, result);
    result.openOlderThanDays = await this.prisma.report.count({
      where: { status: ReportStatus.OPEN, createdAt: { lt: daysBefore(now, OPEN_REPORT_REMINDER_DAYS) } },
    });
    await this.scrubDeletedSubjectUsernames(now);

    return result;
  }

  /**
   * Holds that ran out since the last daily run (docs/moderation.md §7):
   * announced in one `report.hold.lapsed` line, so someone decides whether to
   * renew them before the purge takes the report.
   */
  private async reportLapsedHolds(now: Date): Promise<number> {
    const lapsed = await this.prisma.report.findMany({
      where: { holdUntil: { gte: new Date(now.getTime() - DAY_MS), lte: now } },
      orderBy: { holdUntil: "asc" },
      select: { id: true, holdReason: true },
    });
    if (lapsed.length > 0) {
      this.logger.warn(
        {
          event: ALERT_EVENTS.REPORT_HOLD_LAPSED,
          lapsed: lapsed.length,
          reportIds: lapsed.slice(0, STALE_REPORT_SAMPLE_SIZE).map((report) => report.id),
          holdReasons: [...new Set(lapsed.map((report) => report.holdReason))],
          severity: ALERT_SEVERITY.TICKET,
          audit: true,
        },
        "Report holds lapsed; renew them or let the retention purge take the reports",
      );
    }
    return lapsed.length;
  }

  /**
   * Discards the copies of removed intimate images that are still kept and no
   * longer may be: the hold that saved one ran out, its discard failed, or it
   * was made after the removal. A discard clears both keys, so this finds only
   * what one missed.
   *
   * Runs after retryFailedCopies, so an image whose copy had failed is copied
   * first: that records its hash and deletes the original.
   */
  private async discardLeftImages(now: Date): Promise<void> {
    // keepsItsCopy, in SQL. No limit: copies that keep failing would hide the ones behind them.
    const left = await this.prisma.$queryRaw<{ reportId: string }[]>`
      WITH removed AS (
        SELECT e."id", e."sha256", e."objectS3Key"
        FROM "ReportEvidence" AS e JOIN "Report" AS r ON r."id" = e."reportId"
        WHERE r."reason" = 'NON_CONSENSUAL_INTIMATE_IMAGE' AND r."status" = 'ACTIONED'
      )
      SELECT e."reportId"
      FROM "ReportEvidence" AS e JOIN "Report" AS r ON r."id" = e."reportId"
      WHERE (e."evidenceS3Key" IS NOT NULL OR e."objectS3Key" IS NOT NULL)
        AND r."reason" <> 'CHILD_SAFETY'
        AND (r."holdUntil" IS NULL OR r."holdUntil" < ${now})
        AND (
          e."id" IN (SELECT "id" FROM removed)
          OR e."sha256" IN (SELECT "sha256" FROM removed)
          OR e."objectS3Key" IN (SELECT "objectS3Key" FROM removed)
        )`;
    for (const { reportId } of left) {
      try {
        await this.discardImages([reportId], now);
      } catch (error) {
        // The next run finds it again. Thrown, it would stop the retention purge on every run.
        this.logger.error(
          { err: error as Error, event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED, reportId },
          "Intimate image's evidence could not be discarded; the next run tries again",
        );
      }
    }
  }

  /**
   * The ceiling on OPEN reports (docs/moderation.md §7): one filed more than
   * REPORT_RETENTION_DAYS ago whose target is gone (the photo, the account or
   * the event) and that isn't held closes as TARGET_GONE, by the system. Its
   * evidence then follows the ordinary retention from that day. Nothing about
   * it is left to remove, and the weekly reminder has named it all along.
   */
  private async closeAbandonedOpenReports(now: Date, batchSize: number): Promise<number> {
    const retentionDays = this.configService.getOrThrow<number>("moderation.reportRetentionDays");
    const abandoned = await this.prisma.report.findMany({
      where: {
        status: ReportStatus.OPEN,
        createdAt: { lt: daysBefore(now, retentionDays) },
        AND: [
          { OR: [{ holdUntil: null }, { holdUntil: { lt: now } }] },
          {
            OR: [
              { targetType: ReportTargetType.PHOTO, photoId: null },
              { targetType: ReportTargetType.MEMBER, reportedUserId: null },
              { targetType: ReportTargetType.EVENT, eventId: null },
            ],
          },
        ],
      },
      orderBy: { createdAt: "asc" },
      take: batchSize,
      select: { id: true, targetType: true },
    });
    if (abandoned.length === 0) return 0;

    let closed = 0;
    for (const targetType of Object.values(ReportTargetType)) {
      const ids = abandoned.filter((report) => report.targetType === targetType).map((report) => report.id);
      if (ids.length === 0) continue;
      const { count } = await this.prisma.report.updateMany({
        where: { id: { in: ids }, status: ReportStatus.OPEN },
        data: {
          status: ReportStatus.TARGET_GONE,
          closedReason: TARGET_GONE_CLOSED_REASON[targetType],
          closedByRole: ReportActorRole.SYSTEM,
          resolvedAt: now,
        },
      });
      closed += count;
    }
    this.logger.info(
      {
        event: "report.retention.open_closed",
        closed,
        reportIds: abandoned.slice(0, STALE_REPORT_SAMPLE_SIZE).map((report) => report.id),
        retentionDays,
        audit: true,
      },
      "Open reports past the retention window, whose target is gone, closed",
    );
    return closed;
  }

  /**
   * Nulls the subject's username on evidence about accounts that no longer
   * exist (EV-200). Account deletion does this itself, except on reports
   * under a child-safety or law-enforcement hold; this catches those once
   * the hold has ended, and anything deleted before the rule existed.
   * Returns how many rows it scrubbed.
   */
  async scrubDeletedSubjectUsernames(now: Date = new Date()): Promise<number> {
    const scrubbed = await this.prisma.$executeRaw`
      UPDATE "ReportEvidence" AS e
      SET "subjectUsername" = NULL
      FROM "Report" AS r
      WHERE r."id" = e."reportId"
        AND e."subjectUsername" IS NOT NULL
        AND e."subjectUserId" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "User" AS u WHERE u."id" = e."subjectUserId")
        AND NOT (
          COALESCE(r."holdReason"::text = ANY(${SUBJECT_USERNAME_HOLD_REASONS}::text[]), false)
          AND COALESCE(r."holdUntil" > ${now}, false)
        )`;
    if (scrubbed > 0) {
      this.logger.info(
        { event: "report.evidence.subject_username_scrubbed", scrubbed, audit: true },
        "Usernames of deleted accounts removed from report evidence",
      );
    }
    return scrubbed;
  }

  /**
   * Copies again what a delete couldn't, then deletes the original once
   * nothing references it any more: the delete that wanted it gone already
   * happened, and only the copy was holding it back. An original that is gone
   * from storage is given up; its derived copies go, as that delete wanted.
   */
  private async retryFailedCopies(batchSize: number, result: EvidenceJobResult): Promise<void> {
    const failed = await this.prisma.reportEvidence.findMany({
      where: FAILED_EVIDENCE_COPIES,
      orderBy: { quarantineFailedAt: "asc" },
      take: batchSize,
      select: { id: true, reportId: true, objectS3Key: true },
    });

    for (const candidate of failed) {
      // Discarding an intimate image takes it from its other reports too, those in this batch included.
      const waiting = { id: candidate.id, ...FAILED_EVIDENCE_COPIES };
      if ((await this.prisma.reportEvidence.count({ where: waiting })) === 0) continue;
      result.retried += 1;
      const outcome = await this.quarantine(candidate);
      if (outcome === "gone" && !(await this.isInUse(candidate.objectS3Key!))) {
        await this.deleteOriginal(candidate.objectS3Key!);
      }
      if (outcome !== "done") continue;
      result.quarantined += 1;
      await this.finishRemoval(candidate);

      await this.deleteUnusedOriginal(candidate.objectS3Key!);
    }
  }

  /** Deletes an original that was only kept for its evidence copy, unless something still needs it. */
  private async deleteUnusedOriginal(key: string): Promise<void> {
    if (await this.isStillReferenced(key)) return;
    await this.deleteOriginal(key);
  }

  private async deleteOriginal(key: string): Promise<void> {
    try {
      // A photo original kept its derived copies while it was retained; they go with it now.
      await deleteObjectWithDerivatives(this.s3Service, key);
    } catch {
      // An orphan for the reconciler now: nothing protects it any more.
    }
  }

  /**
   * The copy just made recorded the image's hash, which may have been unknown
   * at the verdict: its identical copies are looked for now, and an intimate
   * image's evidence is discarded. For every report on the object: the one that
   * removed it may not be the first to get its copy. Does nothing for an image
   * that wasn't removed. A failure is found again by discardLeftImages for an
   * intimate image; thrown, it would stop the purge.
   */
  private async finishRemoval({ reportId, objectS3Key }: QuarantineCandidate): Promise<void> {
    try {
      const others = await this.prisma.reportEvidence.findMany({
        where: { objectS3Key, reportId: { not: reportId } },
        select: { reportId: true },
      });
      await this.discardImages([reportId, ...others.map((other) => other.reportId)]);
    } catch (error) {
      this.logger.error(
        { err: error as Error, event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED, reportId },
        "Removed image's identical copies could not be looked for after its copy was made",
      );
    }
  }

  /** Removes identical copies of removed images that are still up, because the removal that found them failed. */
  private async removeMissedCopies(now: Date): Promise<void> {
    const reportIds = await this.identicalCopiesService.findReportsWithCopiesLeft(now);
    if (reportIds.length === 0) return;

    this.logger.warn(
      {
        event: "report.identical_copies.found_late",
        images: reportIds.length,
        reportIds: reportIds.slice(0, STALE_REPORT_SAMPLE_SIZE),
        audit: true,
      },
      "Copies of removed images were still up; removing them now",
    );
    for (const reportId of reportIds) {
      try {
        await this.discardImages([reportId], now);
      } catch (error) {
        // The next run finds it again. Thrown, it would stop the retention purge on every run.
        this.logger.error(
          { err: error as Error, event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED, reportId },
          "Identical copies of a removed image are still up; the next run tries again",
        );
      }
    }
  }

  // The original is a live photo, cover or profile picture again only if a row points at it.
  private async isInUse(key: string): Promise<boolean> {
    const [photo, cover, avatar] = await Promise.all([
      this.prisma.photo.count({ where: { s3Key: key } }),
      this.prisma.event.count({ where: { coverS3Key: key } }),
      this.prisma.userDetails.count({ where: { avatarS3Key: key } }),
    ]);
    return photo + cover + avatar > 0;
  }

  private async isStillReferenced(key: string): Promise<boolean> {
    const [inUse, waiting] = await Promise.all([
      this.isInUse(key),
      this.prisma.reportEvidence.count({ where: { objectS3Key: key, evidenceS3Key: null } }),
    ]);
    return inUse || waiting > 0;
  }

  /**
   * Deletes closed reports whose retention window has passed, with their
   * evidence objects, unless the platform holds them. Objects go first: a
   * report whose objects could not be deleted stays, and the next run tries
   * again, so no evidence object is ever left without its row. The reports
   * stay locked meanwhile: a hold is either seen here, or waits and finds the
   * report gone, so nobody is told that something purged is held.
   */
  private async purgeExpired(now: Date, batchSize: number, result: EvidenceJobResult): Promise<void> {
    const retentionDays = this.configService.getOrThrow<number>("moderation.reportRetentionDays");
    const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

    const expired: Prisma.ReportWhereInput = {
      status: { not: ReportStatus.OPEN },
      resolvedAt: { lt: cutoff },
      OR: [{ holdUntil: null }, { holdUntil: { lt: now } }],
    };
    const due = await this.prisma.report.findMany({
      where: expired,
      orderBy: { resolvedAt: "asc" },
      take: batchSize,
      select: { id: true },
    });
    if (due.length === 0) return;

    const count = await this.prisma.$transaction(
      async (tx) => {
        const ids = due.map((report) => report.id);
        await lockReports(tx, ids);
        const locked = await tx.report.findMany({
          where: { AND: [{ id: { in: ids } }, expired] },
          select: { id: true, evidence: { select: { reportId: true, evidenceS3Key: true, objectS3Key: true } } },
        });

        const keys = locked.flatMap(({ evidence }) => (evidence && copyKeyOf(evidence)) ?? []);
        const named = new Set(locked.flatMap(({ evidence }) => evidence?.evidenceS3Key ?? []));
        let failedKeys = new Set<string>();
        if (keys.length > 0) {
          try {
            const outcome = await this.s3Service.deleteObjects(keys);
            failedKeys = new Set(outcome.failed.map((failure) => failure.key));
            result.purgedObjects += outcome.deleted.filter((key) => named.has(key)).length;
          } catch {
            failedKeys = new Set(keys);
          }
        }

        const purgeable = locked.filter(({ evidence }) => {
          const key = evidence && copyKeyOf(evidence);
          return !key || !failedKeys.has(key);
        });
        result.purgeFailed += locked.length - purgeable.length;
        if (purgeable.length === 0) return 0;

        const purged = await tx.report.deleteMany({ where: { id: { in: purgeable.map((report) => report.id) } } });
        return purged.count;
      },
      { timeout: LOCKED_DELETE_TIMEOUT_MS },
    );
    if (count === 0) return;
    result.purgedReports += count;
    this.logger.info(
      { event: "report.retention.purged", reports: count, objects: result.purgedObjects, cutoff, audit: true },
      "Reports past the retention window purged",
    );
  }

  /** The image was discarded (discardImage) while this copy was made. One that can't be deleted is left to the daily job. */
  private async discardLateCopy({ id, reportId }: QuarantineCandidate, evidenceS3Key: string): Promise<void> {
    try {
      await this.s3Service.deleteObject(evidenceS3Key);
    } catch (error) {
      this.logDiscardFailed(error, reportId);
      await this.prisma.reportEvidence.updateMany({ where: { id }, data: { evidenceS3Key } });
    }
  }

  private async quarantine(candidate: QuarantineCandidate): Promise<QuarantineOutcome> {
    if (!candidate.objectS3Key) return "done";

    const evidenceS3Key = buildEvidenceS3Key(candidate.reportId, candidate.objectS3Key);
    try {
      const { sha256 } = await this.s3Service.copyObject(candidate.objectS3Key, evidenceS3Key);
      const { count } = await this.prisma.reportEvidence.updateMany({
        where: { id: candidate.id, objectS3Key: { not: null } },
        // S3 may return no hash; one already known stays.
        data: { evidenceS3Key, sha256: sha256 ?? undefined, quarantinedAt: new Date(), quarantineFailedAt: null },
      });
      if (count === 0) {
        await this.discardLateCopy(candidate, evidenceS3Key);
        return "done";
      }
      this.logger.info(
        { event: "report.evidence.quarantined", reportId: candidate.reportId, audit: true },
        "Reported object copied to evidence",
      );
      return "done";
    } catch (error) {
      if (error instanceof S3SourceGoneError && (await this.giveUpCopy(candidate))) return "gone";
      this.logger.error(
        { err: error as Error, event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED, reportId: candidate.reportId },
        "Reported object could not be copied to evidence; keeping the original",
      );
      await this.prisma.reportEvidence
        .update({ where: { id: candidate.id }, data: { quarantineFailedAt: new Date() } })
        .catch(() => undefined);
      return "failed";
    }
  }

  /**
   * Ends the retries of a copy whose original is gone from storage, with one
   * last alert. The row keeps the original's key, which tells the reports about
   * the same photo or cover together. False when the row no longer waits for
   * this very object, which may have moved (AccountDeletionOutboxService), or
   * can't be saved: then it is a failure like any other.
   */
  private async giveUpCopy({ id, reportId, objectS3Key }: QuarantineCandidate): Promise<boolean> {
    const { count } = await this.prisma.reportEvidence
      .updateMany({ where: { id, objectS3Key, evidenceS3Key: null }, data: { quarantineFailedAt: null } })
      .catch(() => ({ count: 0 }));
    if (count === 0) return false;

    this.logger.error(
      { event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED, reportId, audit: true },
      "Reported object is gone from storage, so it has no evidence copy; not trying again",
    );
    return true;
  }
}
