import { forwardRef, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  Prisma,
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
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { STALE_REPORT_SAMPLE_SIZE } from "../moderation.constants";
import { OPEN_REPORT_REMINDER_DAYS, daysBefore } from "../report-deadlines";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Why the ceiling closes a report: what of its target is gone. */
const TARGET_GONE_CLOSED_REASON: Record<ReportTargetType, ReportClosedReason> = {
  PHOTO: ReportClosedReason.PHOTO_DELETED,
  MEMBER: ReportClosedReason.ACCOUNT_DELETED,
  EVENT: ReportClosedReason.EVENT_DELETED,
};
import { buildEvidenceS3Key } from "./evidence.constants";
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
   * retries the copy. Never throws.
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
      if (!(await this.quarantine(candidate))) retained.add(candidate.objectS3Key!);
    }

    return { deletable: keys.filter((key) => !retained.has(key)), retained: [...retained] };
  }

  /**
   * For the intimate-image reports among these that were actioned: deletes
   * their evidence copies and forgets the objects they point at, keeping the
   * hash and the metadata. Keeping a copy would undo the removal the person
   * asked for (docs/moderation.md §7). Reports for any other reason, and
   * reports under a hold, keep their evidence. A copy that can't be deleted
   * stays referenced, and the daily evidence job tries again. So does an image
   * with no hash yet (S3 was down at the verdict): the hash is what finds its
   * identical copies and refuses the same bytes later, so it comes first.
   */
  async discardImages(reportIds: string[], now: Date = new Date()): Promise<void> {
    if (reportIds.length === 0) return;
    // Identical copies go too, each under a linked report whose evidence is discarded below (EV-201).
    reportIds = [...reportIds, ...(await this.identicalCopiesService.removeCopies(reportIds, now))];

    const discardable: Prisma.ReportWhereInput = {
      reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
      status: ReportStatus.ACTIONED,
      OR: [{ holdUntil: null }, { holdUntil: { lt: now } }],
    };
    const rows = await this.prisma.reportEvidence.findMany({
      where: { reportId: { in: reportIds }, report: discardable },
      select: { id: true, reportId: true, evidenceS3Key: true, objectS3Key: true, sha256: true },
    });
    for (const row of rows) {
      try {
        if (await this.isWaitingForItsHash(row, now)) continue;
        const discarded = await this.prisma.$transaction(
          async (tx) => {
            // A hold set since the read above keeps the copy; one that comes now waits and sees it gone.
            await lockReports(tx, [row.reportId]);
            if ((await tx.report.count({ where: { AND: [{ id: row.reportId }, discardable] } })) === 0) return false;
            if (row.evidenceS3Key) await this.s3Service.deleteObject(row.evidenceS3Key);
            // Without its key the original no longer counts as needed, so a copy
            // that failed is never retried and the reconciler may take the object.
            await tx.reportEvidence.update({
              where: { id: row.id },
              data: { evidenceS3Key: null, objectS3Key: null, quarantineFailedAt: null },
            });
            return true;
          },
          { timeout: LOCKED_DELETE_TIMEOUT_MS },
        );
        if (!discarded) continue;
        this.logger.info(
          { event: "report.evidence.discarded", reportId: row.reportId, audit: true },
          "Intimate image's evidence copy deleted; its hash is kept",
        );
      } catch (error) {
        this.logger.error(
          { err: error as Error, event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED, reportId: row.reportId },
          "Intimate image's evidence copy could not be deleted",
        );
      }
    }
  }

  /**
   * Whether a removed image is stored but has no hash, after removeCopies just
   * tried to read it. An original without a copy is marked for the job's copy
   * retry, which records the hash. An image that is gone for good has nothing
   * left to hash, so it waits for nothing.
   */
  private async isWaitingForItsHash(
    row: Pick<ReportEvidence, "id" | "reportId" | "evidenceS3Key" | "objectS3Key" | "sha256">,
    now: Date,
  ): Promise<boolean> {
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
   * were missed, then purge what is past the retention window.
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
   * renew them before the purge takes the report. An actioned intimate-image
   * report among them loses its evidence copy now, as it would have at the
   * verdict without the hold. So does any other that should have lost it
   * before and still has a key, unannounced: its hold ran out earlier (a
   * skipped run), or the discard failed, at the verdict or since.
   *
   * Runs after retryFailedCopies, so an image whose copy had failed is copied
   * first: that records its hash and deletes the original.
   */
  private async reportLapsedHolds(now: Date): Promise<number> {
    const dayAgo = new Date(now.getTime() - DAY_MS);
    const rows = await this.prisma.report.findMany({
      where: {
        OR: [
          { holdUntil: { gte: dayAgo, lte: now } },
          // A discard clears both keys, so this finds only what one missed. No
          // limit: copies that keep failing would hide the ones behind them.
          {
            reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
            status: ReportStatus.ACTIONED,
            OR: [{ holdUntil: null }, { holdUntil: { lte: now } }],
            evidence: { is: { OR: [{ evidenceS3Key: { not: null } }, { objectS3Key: { not: null } }] } },
          },
        ],
      },
      orderBy: { holdUntil: "asc" },
      select: { id: true, eventId: true, holdReason: true, holdUntil: true },
    });
    const lapsed = rows.filter((report) => report.holdUntil && report.holdUntil >= dayAgo);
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
    for (const { id: reportId } of rows) {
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
    return lapsed.length;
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
   * happened, and only the copy was holding it back.
   */
  private async retryFailedCopies(batchSize: number, result: EvidenceJobResult): Promise<void> {
    const failed = await this.prisma.reportEvidence.findMany({
      where: { quarantineFailedAt: { not: null }, evidenceS3Key: null, objectS3Key: { not: null } },
      orderBy: { quarantineFailedAt: "asc" },
      take: batchSize,
      select: { id: true, reportId: true, objectS3Key: true },
    });

    for (const candidate of failed) {
      result.retried += 1;
      if (!(await this.quarantine(candidate))) continue;
      result.quarantined += 1;
      await this.finishRemoval(candidate.reportId);

      const key = candidate.objectS3Key!;
      if (await this.isStillReferenced(key)) continue;
      try {
        // A photo original kept its derived copies while it was retained; they go with it now.
        await deleteObjectWithDerivatives(this.s3Service, key);
      } catch {
        // An orphan for the reconciler now: its copy exists, so nothing protects it any more.
      }
    }
  }

  /**
   * The copy just made recorded the image's hash, which may have been unknown
   * at the verdict: its identical copies are looked for now, and an intimate
   * image's evidence is discarded. Does nothing for a report that removed
   * nothing. A failure is found again by reportLapsedHolds for an intimate
   * image; thrown, it would stop the purge.
   */
  private async finishRemoval(reportId: string): Promise<void> {
    try {
      await this.discardImages([reportId]);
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

  // The original is a live photo or cover again only if a row points at it.
  private async isStillReferenced(key: string): Promise<boolean> {
    const [photo, cover, waiting] = await Promise.all([
      this.prisma.photo.count({ where: { s3Key: key } }),
      this.prisma.event.count({ where: { coverS3Key: key } }),
      this.prisma.reportEvidence.count({ where: { objectS3Key: key, evidenceS3Key: null } }),
    ]);
    return photo + cover + waiting > 0;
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
          select: { id: true, evidence: { select: { evidenceS3Key: true } } },
        });

        const keys = locked.flatMap((report) =>
          report.evidence?.evidenceS3Key ? [report.evidence.evidenceS3Key] : [],
        );
        let failedKeys = new Set<string>();
        if (keys.length > 0) {
          try {
            const outcome = await this.s3Service.deleteObjects(keys);
            failedKeys = new Set(outcome.failed.map((failure) => failure.key));
            result.purgedObjects += outcome.deleted.length;
          } catch {
            failedKeys = new Set(keys);
          }
        }

        const purgeable = locked.filter(
          (report) => !report.evidence?.evidenceS3Key || !failedKeys.has(report.evidence.evidenceS3Key),
        );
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

  private async quarantine(candidate: QuarantineCandidate): Promise<boolean> {
    if (!candidate.objectS3Key) return true;

    const evidenceS3Key = buildEvidenceS3Key(candidate.reportId, candidate.objectS3Key);
    try {
      const { sha256 } = await this.s3Service.copyObject(candidate.objectS3Key, evidenceS3Key);
      await this.prisma.reportEvidence.update({
        where: { id: candidate.id },
        // S3 may return no hash; one already known stays.
        data: { evidenceS3Key, sha256: sha256 ?? undefined, quarantinedAt: new Date(), quarantineFailedAt: null },
      });
      this.logger.info(
        { event: "report.evidence.quarantined", reportId: candidate.reportId, audit: true },
        "Reported object copied to evidence",
      );
      return true;
    } catch (error) {
      this.logger.error(
        { err: error as Error, event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED, reportId: candidate.reportId },
        "Reported object could not be copied to evidence; keeping the original",
      );
      await this.prisma.reportEvidence
        .update({ where: { id: candidate.id }, data: { quarantineFailedAt: new Date() } })
        .catch(() => undefined);
      return false;
    }
  }
}
