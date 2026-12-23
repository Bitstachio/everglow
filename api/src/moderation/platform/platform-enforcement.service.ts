import { Injectable, NotFoundException } from "@nestjs/common";
import {
  AccessLevel,
  ReportActorRole,
  ReportClosedReason,
  ReportEscalation,
  ReportStatus,
  ReportTargetType,
  User,
} from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { ApiException } from "src/common/errors/api.exception";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { findEventsWithoutWorkingOrganizer } from "src/events/last-organizer";
import { giveBackSuspendedDays } from "src/photos/gallery-give-back";
import { saveGallerySummary } from "src/photos/gallery-summary";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { isRecordNotFound } from "src/prisma/prisma.errors";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { hashProviderSub } from "src/users/deleted-provider-sub";
import { recordAdminAction } from "../admin-audit";
import { EvidenceService } from "../evidence/evidence.service";
import { NOT_CHILD_SAFETY } from "../moderation.constants";
import { keepModeratorReports } from "../moderator-reports";
import { assertNoOwnReportWaits, assertNotOwnCase, assertNotOwnEvent } from "../own-case";
import { isOnPlatformTeam } from "../platform-team";
import { findReportedEventIds, lockEvents, lockEventReports, settledWithTheEvent } from "../report-closure";
import { logEscalations } from "../report-escalation";
import { liftReviewWhenEventReportsSettled } from "../review-lift";
import { coverVersionOf } from "./event-covers";
import { EventLossDto } from "./dto/event-loss.dto";
import { eventLossAfter, NOTHING, outcomeForReports } from "./event-loss";
import {
  lockEvent,
  newestEventReportAt,
  ShownEventState,
  whoChangedAccountSuspension,
  whoChangedSuspension,
  whoEndedReview,
} from "./event-state";
import { assertAsShown, assertNoMoreLost, assertNoNewerReport, findLastAction } from "./shown-state";

/**
 * What the platform does to an event or an account (docs/moderation.md §8):
 * suspend and restore them, fix or delete an event. Each one closes the
 * reports it settles as the platform, is audit-logged with the moderator, and
 * is saved together with its entry in the audit log (recordAdminAction).
 * A moderator leaves their own case to another one (assertNotOwnCase), except
 * that lifting a suspension is open to all: it settles no report, and a
 * suspended moderator can't reach it for themselves.
 */
@Injectable()
export class PlatformEnforcementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
    private readonly evidenceService: EvidenceService,
    private readonly photoPurgeService: PhotoPurgeService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Hides the event from its members and makes it read-only. Its OPEN reports
   * about the event itself close as EVENT_SUSPENDED: this is the verdict on
   * them, except on the intimate-image and child-safety ones
   * (settledWithTheEvent) and those about a moderator (keepModeratorReports).
   * Idempotent. They may be all that keeps an event nobody is in, so it is
   * refused when it would delete more than the page said (assertNoMoreLost). A
   * page that doesn't show the event said nothing.
   */
  async suspendEvent(eventId: string, moderatorId: string, shownLoss: EventLossDto = NOTHING): Promise<void> {
    const suspended = await this.prisma.$transaction(async (tx) => {
      await lockEventReports(tx, eventId);
      const event = await lockEvent(tx, eventId);
      if (!event) throw this.eventNotFound(eventId);
      const ownCase = await assertNotOwnEvent(tx, moderatorId, eventId);
      if (event.suspendedAt) return null;
      assertNoMoreLost(shownLoss, await eventLossAfter(tx, eventId, "SUSPEND"));

      await tx.event.update({ where: { id: eventId }, data: { suspendedAt: new Date() } });
      const { settled } = await keepModeratorReports(tx, settledWithTheEvent(eventId));
      const { count: closedReports } = await tx.report.updateMany({
        where: settled,
        data: this.closure(ReportStatus.ACTIONED, ReportClosedReason.EVENT_SUSPENDED, moderatorId),
      });
      await recordAdminAction(tx, {
        action: "EVENT_SUSPENDED",
        actorId: moderatorId,
        eventId,
        ownCase,
        details: { closedReports },
      });
      return { closedReports, ownCase };
    });
    if (!suspended) return;
    this.logger.info(
      { event: "event.suspended", eventId, moderatorId, ...suspended, audit: true },
      "Event suspended by the platform",
    );
  }

  /**
   * Lifts a suspension, and dismisses the OPEN reports about the event itself:
   * the event is fine as it is, or fine once fixed. Its intimate-image and
   * child-safety ones stay OPEN (settledWithTheEvent), and so do those about a
   * moderator (keepModeratorReports). With none left the review ends too.
   * Otherwise it stays until they are decided: without it nothing would keep the
   * photos once the gallery closes. Its gallery gets
   * back the days the suspension took (giveBackSuspendedDays), whatever number
   * of events its creator has open by now: a limit is no reason to keep one
   * suspended. It holds only for what the page showed (assertAsShown), and never
   * deletes more than the page said (assertNoMoreLost).
   */
  async restoreEvent(eventId: string, moderatorId: string, shown: ShownEventState): Promise<void> {
    const restored = await this.prisma.$transaction(async (tx) => {
      await lockEventReports(tx, eventId);
      const event = await lockEvent(tx, eventId);
      if (!event) throw this.eventNotFound(eventId);
      const ownCase = await assertNotOwnEvent(tx, moderatorId, eventId);
      const { suspendedAt, underReviewAt } = event;
      // A review that a report left OPEN keeps up stays, and the same request again is still a repeat.
      const isReviewKept =
        underReviewAt !== null &&
        underReviewAt.getTime() === shown.underReviewAt?.getTime() &&
        (await outcomeForReports(tx, eventId)).keepsReview;
      const isRepeat = await assertAsShown(tx, {
        moderatorId,
        ownCase,
        shown: { suspendedAt: shown.suspendedAt, underReviewAt: shown.underReviewAt },
        current: { suspendedAt, underReviewAt },
        asked: { action: "EVENT_RESTORED", isSo: !suspendedAt && (!underReviewAt || isReviewKept) },
        whoChanged: (changed) =>
          changed.includes("suspendedAt")
            ? whoChangedSuspension(tx, eventId, suspendedAt)
            : whoEndedReview(tx, eventId, shown.underReviewAt, underReviewAt),
      });
      if (isRepeat) return null;
      assertNoMoreLost(shown.loss, await eventLossAfter(tx, eventId, "RESTORE"));
      // Nobody can file one until this is saved: a new report waits for the lock on its event.
      assertNoNewerReport(shown.newestEventReportAt, await newestEventReportAt(tx, eventId));

      const galleryClosesAt = await giveBackSuspendedDays(tx, eventId);
      if (suspendedAt) await tx.event.update({ where: { id: eventId }, data: { suspendedAt: null } });
      const { settled } = await keepModeratorReports(tx, settledWithTheEvent(eventId));
      const { count: closedReports } = await tx.report.updateMany({
        where: settled,
        data: this.closure(ReportStatus.DISMISSED, ReportClosedReason.DISMISSED, moderatorId),
      });
      const endedReview = await liftReviewWhenEventReportsSettled(tx, eventId);
      if (!suspendedAt && !endedReview && closedReports === 0) return null;
      await recordAdminAction(tx, {
        action: "EVENT_RESTORED",
        actorId: moderatorId,
        eventId,
        ownCase,
        details: { closedReports, galleryClosesAt },
      });
      return { closedReports, ownCase, galleryClosesAt };
    });
    if (!restored) return;
    this.logger.info(
      { event: "event.restored", eventId, moderatorId, ...restored, audit: true },
      "Event restored by the platform",
    );
  }

  /** A smaller fix to a reported event: its title. */
  async editEvent(eventId: string, moderatorId: string, title: string, shown: { title: string }): Promise<void> {
    const edited = await this.prisma.$transaction(async (tx) => {
      const event = await lockEvent(tx, eventId);
      if (!event) throw this.eventNotFound(eventId);
      const ownCase = await assertNotOwnEvent(tx, moderatorId, eventId);
      const isDone = event.title === title;
      const isRepeat = await assertAsShown(tx, {
        moderatorId,
        ownCase,
        shown: { title: shown.title },
        current: { title: event.title },
        asked: { action: "EVENT_EDITED", isSo: isDone },
        // An organizer may have changed it as well, so nobody else is ever named.
        whoChanged: async () => {
          const last = await findLastAction(tx, { eventId }, ["EVENT_EDITED"]);
          return isDone && last?.actorId === moderatorId ? last : null;
        },
      });
      if (isRepeat || isDone) return null;

      await tx.event.update({ where: { id: eventId }, data: { title } });
      // That it changed, never what it said or says now.
      const details = { titleChanged: true };
      await recordAdminAction(tx, { action: "EVENT_EDITED", actorId: moderatorId, eventId, ownCase, details });
      return { ownCase };
    });
    if (!edited) return;
    this.logger.info(
      { event: "event.edited_by_platform", eventId, moderatorId, ...edited, audit: true },
      "Event edited by the platform",
    );
  }

  /**
   * Removes a reported cover. Its evidence copy is made first, as for any
   * reported object (§7), and the object goes last: once the row and the audit
   * entry are saved, a failed delete only leaves an object no event points at,
   * which the orphan reconciler takes.
   */
  async removeCover(eventId: string, moderatorId: string, coverVersion: string): Promise<void> {
    const event = await this.findEvent(eventId);
    const ownCase = await assertNotOwnEvent(this.prisma, moderatorId, eventId);

    // Another cover than the page showed is refused below, with nothing copied.
    const key = coverVersionOf(event.coverS3Key) === coverVersion ? event.coverS3Key : null;
    const { deletable } = await this.evidenceService.preserveBeforeDelete(key ? [key] : []);
    const removed = await this.prisma.$transaction(async (tx) => {
      const current = await lockEvent(tx, eventId);
      if (!current) throw this.eventNotFound(eventId);
      const isRepeat = await assertAsShown(tx, {
        moderatorId,
        ownCase,
        shown: { coverVersion },
        current: { coverVersion: coverVersionOf(current.coverS3Key) },
        // A cover never comes back, so the one the page showed is gone.
        asked: { action: "EVENT_COVER_REMOVED", isSo: true },
        whoChanged: () =>
          tx.adminAuditEntry.findFirst({
            where: {
              eventId,
              action: "EVENT_COVER_REMOVED",
              details: { path: ["coverVersion"], equals: coverVersion },
            },
          }),
      });
      if (isRepeat) return false;

      await tx.event.update({ where: { id: eventId }, data: { coverS3Key: null, coverUpdatedById: null } });
      await recordAdminAction(tx, {
        action: "EVENT_COVER_REMOVED",
        actorId: moderatorId,
        eventId,
        ownCase,
        details: { coverVersion },
      });
      return true;
    });
    if (!removed) return;
    if (key && deletable.length > 0) await this.deleteCoverObject(eventId, key);
    this.logger.info(
      { event: "event.cover.removed_by_platform", eventId, moderatorId, ownCase, audit: true },
      "Cover removed",
    );
  }

  /**
   * Deletes the event as the platform's verdict, whatever its state. Its OPEN
   * reports close first, as EVENT_DELETED, so they outlive it as a record
   * with the event's title. Child-safety ones and those about a moderator
   * outlive it OPEN, to be decided on what is kept of them (NOT_CHILD_SAFETY,
   * keepModeratorReports). Then it goes as an organizer's delete does: rows
   * in the transaction, objects after, with evidence copies made first.
   */
  async deleteEvent(eventId: string, moderatorId: string): Promise<void> {
    await this.findEvent(eventId);

    const { photoKeys, coverKey, closedIds, moved, ownCase } = await this.prisma.$transaction(async (tx) => {
      await lockEventReports(tx, eventId);
      // It settles the reports on the event's photos and members as well.
      const ownCase = await assertNotOwnEvent(tx, moderatorId, eventId, { eventId });
      // The delete's own lock, before the summary's link to the event takes a
      // weaker one: another delete is then waited for and answered with a 404.
      // And before the reports: a repeat of one takes them in this order.
      await tx.$queryRaw`SELECT 1 FROM "Event" WHERE "id" = ${eventId}::uuid FOR UPDATE`;
      const { settled, moved } = await keepModeratorReports(tx, {
        eventId,
        status: ReportStatus.OPEN,
        ...NOT_CHILD_SAFETY,
      });
      const reports = await tx.report.updateManyAndReturn({
        where: settled,
        data: this.closure(ReportStatus.ACTIONED, ReportClosedReason.EVENT_DELETED, moderatorId),
        select: { id: true },
      });
      // Its gallery may still be open; the numbers stay, as for one that closed.
      await saveGallerySummary(tx, eventId);
      const photos = await tx.photo.findMany({ where: { eventId }, select: { s3Key: true } });
      const deleted = await tx.event
        .delete({ where: { id: eventId } })
        .catch((error: unknown) => this.rethrowEventWrite(eventId, error));
      await recordAdminAction(tx, {
        action: "EVENT_DELETED",
        actorId: moderatorId,
        eventId,
        ownCase,
        details: { closedReports: reports.length, deletedPhotos: photos.length },
      });
      return {
        photoKeys: photos.map((photo) => photo.s3Key),
        coverKey: deleted.coverS3Key,
        closedIds: reports.map((report) => report.id),
        moved,
        ownCase,
      };
    });
    const closed = closedIds.length;

    this.logger.info(
      {
        event: "event.deleted_by_platform",
        eventId,
        moderatorId,
        photoCount: photoKeys.length,
        closedReports: closed,
        ownCase,
        audit: true,
      },
      "Event deleted by the platform",
    );
    logEscalations(this.logger, moved, ReportEscalation.TARGET_IS_MODERATOR, { moderatorId });
    await this.photoPurgeService.purgeObjects(coverKey ? [...photoKeys, coverKey] : photoKeys, {
      event: ALERT_EVENTS.EVENT_PHOTOS_PURGED,
      eventId,
      moderatorId,
    });
    // The purge copied every reported photo to evidence; an intimate image's
    // copy goes now, as with any removal of one (§7).
    await this.discardEvidence(eventId, closedIds);
  }

  /**
   * Suspends an account everywhere. Its OPEN member reports close as
   * ACCOUNT_SUSPENDED: this is the verdict on them, except on the child-safety
   * ones (NOT_CHILD_SAFETY). Reports on its photos stay
   * open, since closing them would show the photos again; the platform
   * removes those with its verdicts. Events it leaves without a working
   * organizer (WORKING_ORGANIZER) are suspended with it: nobody in them could
   * keep them in order. Idempotent. A moderator or admin, the caller included, can't be
   * suspended: a suspended account can't reach /admin, so a sole moderator
   * would need a database fix. To suspend one, the role is revoked in the
   * database first (api/docs/moderation-runbook.md). It is the moderator's own
   * case when they have an OPEN report about the account. One about themselves
   * keeps them from suspending anyone: only for whoever filed it would tell
   * them who that is (assertNoOwnReportWaits).
   */
  async suspendUser(userId: string, moderatorId: string): Promise<void> {
    const ownReport = await assertNoOwnReportWaits(this.prisma, moderatorId);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { suspendedAt: true, platformRole: true },
    });
    if (!user) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("User", "ID", userId));
    if (userId === moderatorId || isOnPlatformTeam(user.platformRole)) {
      throw new ApiException("CANNOT_SUSPEND_MODERATOR");
    }
    if (user.suspendedAt) return;

    const now = new Date();
    const aboutMember = { reportedUserId: userId, targetType: ReportTargetType.MEMBER };
    const suspension = await this.prisma.$transaction(async (tx) => {
      // Every event they are in, whatever their role: an organizer's account
      // deletion may be handing one to them right now.
      const memberships = await tx.eventAccess.findMany({ where: { userId }, select: { eventId: true } });
      await lockEvents(tx, {
        organizers: memberships.map((access) => access.eventId),
        reports: await findReportedEventIds(tx, aboutMember),
      });
      const ownCase =
        (await assertNotOwnCase(tx, moderatorId, { reports: { reportedUserId: userId }, keptBy: {} })) || ownReport;
      const { count } = await tx.user.updateMany({
        where: { id: userId, suspendedAt: null },
        data: { suspendedAt: now },
      });
      if (count === 0) {
        // Suspended by another request since the read above, or their account was deleted.
        if ((await tx.user.count({ where: { id: userId } })) > 0) return null;
        throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("User", "ID", userId));
      }
      const reports = await tx.report.updateMany({
        where: { ...aboutMember, status: ReportStatus.OPEN, ...NOT_CHILD_SAFETY },
        data: this.closure(ReportStatus.ACTIONED, ReportClosedReason.ACCOUNT_SUSPENDED, moderatorId),
      });
      // Read again under the locks: who organizes what may have changed since
      // the read that chose them.
      const organized = await tx.eventAccess.findMany({
        where: { userId, accessLevel: AccessLevel.ORGANIZER },
        select: { eventId: true },
      });
      const unorganized = await findEventsWithoutWorkingOrganizer(
        tx,
        organized.map((access) => access.eventId),
      );
      const suspended = await tx.event.updateMany({
        where: { id: { in: unorganized }, suspendedAt: null },
        data: { suspendedAt: now },
      });
      await recordAdminAction(tx, {
        action: "ACCOUNT_SUSPENDED",
        actorId: moderatorId,
        targetUserId: userId,
        ownCase,
        details: { closedReports: reports.count, suspendedEvents: suspended.count },
      });
      return { closed: reports.count, events: suspended.count, ownCase };
    });
    if (!suspension) return;
    const { closed, events, ownCase } = suspension;
    this.logger.info(
      {
        event: "user.suspended",
        userId,
        moderatorId,
        closedReports: closed,
        eventsSuspended: events,
        ownCase,
        audit: true,
      },
      "Account suspended by the platform",
    );
  }

  /**
   * Lifts an account's suspension. Events suspended with it stay suspended
   * until restored one by one.
   *
   * A suspension outlives the account's deletion on its tombstone
   * (docs/account-deletion.md §6a), so lifting clears that too: for a live
   * account, whatever its identity's tombstone still holds; for an account
   * that has since been deleted, the tombstone it left, so the next sign-in
   * starts unsuspended. Once the person has signed in again, the new account
   * carries it, and the deleted one's id lifts it there. 404 when the id has
   * no suspension this can find, so a 204 always means it is lifted.
   *
   * The audit log names only the account the suspension was lifted from. That
   * it was found by a deleted account's id is on the log line alone: an entry
   * is kept for good, and would tie the two accounts to one person after the
   * tombstone that does is purged.
   */
  async unsuspendUser(userId: string, moderatorId: string, shown: Pick<User, "suspendedAt">): Promise<void> {
    await this.liftSuspension(userId, { moderatorId }, shown);
  }

  /** @param shown Left out when the page showed no suspension: it was about a deleted account. */
  private async liftSuspension(
    userId: string,
    by: { moderatorId: string; formerUserId?: string },
    shown?: Pick<User, "suspendedAt">,
  ): Promise<void> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { suspendedAt: true, providerSub: true },
      });
      if (!user) return "DELETED";
      const { suspendedAt } = user;
      if (shown) {
        await assertAsShown(tx, {
          moderatorId: by.moderatorId,
          // Lifting a suspension is nobody's own case: a moderator can't be suspended.
          ownCase: false,
          shown: { suspendedAt: shown.suspendedAt },
          current: { suspendedAt },
          asked: { action: "ACCOUNT_UNSUSPENDED", isSo: !suspendedAt },
          whoChanged: () => whoChangedAccountSuspension(tx, userId, suspendedAt),
        });
      }
      if (!suspendedAt) return "NOT_SUSPENDED";

      await tx.user.update({ where: { id: userId }, data: { suspendedAt: null } });
      await tx.deletedProviderSub.updateMany({
        where: { providerSubHash: hashProviderSub(user.providerSub), suspendedAt: { not: null } },
        data: { suspendedAt: null },
      });
      await recordAdminAction(tx, { action: "ACCOUNT_UNSUSPENDED", actorId: by.moderatorId, targetUserId: userId });
      return "LIFTED";
    });
    // The suspension is on the deleted account's tombstone.
    if (outcome === "DELETED") return this.unsuspendDeletedAccount(userId, by.moderatorId, shown);
    if (outcome === "NOT_SUSPENDED") return;
    this.logger.info({ event: "user.unsuspended", userId, ...by, audit: true }, "Account suspension lifted");
  }

  /**
   * The deletion keeps the suspension's time (completeAccountDeletion), and so
   * does a sign-in that moves it on. So a page opened while the account was
   * alive is still held to the suspension it showed, wherever that is now. One
   * that showed none lifts whatever is there: a deleted account has no page.
   */
  private async unsuspendDeletedAccount(
    formerUserId: string,
    moderatorId: string,
    page?: Pick<User, "suspendedAt">,
  ): Promise<void> {
    const shown = page?.suspendedAt ? { suspendedAt: page.suspendedAt } : undefined;
    const lifted = await this.prisma.$transaction(async (tx) => {
      // A sign-in takes the suspension off the tombstone, and the reconciler purges old ones, at any moment.
      await tx.$queryRaw`SELECT 1 FROM "DeletedProviderSub" WHERE "formerUserId" = ${formerUserId}::uuid FOR UPDATE`;
      const tombstone = await tx.deletedProviderSub.findFirst({
        where: { formerUserId, suspendedAt: { not: null } },
        select: { suspendedAt: true },
      });
      if (!tombstone) return false;
      const { suspendedAt } = tombstone;
      if (shown) {
        await assertAsShown(tx, {
          moderatorId,
          ownCase: false,
          shown,
          current: { suspendedAt },
          asked: { action: "ACCOUNT_UNSUSPENDED", isSo: false },
          whoChanged: () => whoChangedAccountSuspension(tx, formerUserId, suspendedAt),
        });
      }
      await tx.deletedProviderSub.updateMany({ where: { formerUserId }, data: { suspendedAt: null } });
      await recordAdminAction(tx, {
        action: "ACCOUNT_UNSUSPENDED",
        actorId: moderatorId,
        targetUserId: formerUserId,
      });
      return true;
    });
    if (!lifted) return this.unsuspendSuccessor(formerUserId, moderatorId, shown);
    this.logger.info(
      { event: "user.unsuspended", userId: formerUserId, moderatorId, accountDeleted: true, audit: true },
      "Suspension of a deleted account lifted",
    );
  }

  /**
   * Lifts a deleted account's suspension from the account the same person has
   * now. Only one that moved there at sign-in, which is older than the account
   * itself: a suspension given to the new account is a decision of its own,
   * lifted by that account's id.
   */
  private async unsuspendSuccessor(
    formerUserId: string,
    moderatorId: string,
    shown?: Pick<User, "suspendedAt">,
  ): Promise<void> {
    const notFound = new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("User", "ID", formerUserId));
    if ((await this.prisma.deletedProviderSub.count({ where: { formerUserId } })) === 0) throw notFound;

    // The tombstone knows the person only by the hash of their sub (hashProviderSub).
    const [successor] = await this.prisma.$queryRaw<{ id: string; carriedOver: boolean }[]>`
      SELECT u."id", u."suspendedAt" < u."createdAt" AS "carriedOver"
      FROM "User" AS u
      JOIN "DeletedProviderSub" AS d
        ON d."providerSubHash" = encode(sha256(convert_to(u."providerSub", 'UTF8')), 'hex')
      WHERE d."formerUserId" = ${formerUserId}::uuid AND u."suspendedAt" IS NOT NULL`;
    if (!successor) return;
    if (!successor.carriedOver) throw notFound;
    await this.liftSuspension(successor.id, { moderatorId, formerUserId }, shown);
  }

  // Best effort, like ReportsService: the cover is gone from the event already.
  private async deleteCoverObject(eventId: string, coverS3Key: string): Promise<void> {
    try {
      await this.s3Service.deleteObject(coverS3Key);
    } catch (error) {
      this.logger.warn(
        { err: error as Error, event: "event.cover_object_retained", eventId },
        "Removed cover's object could not be deleted from S3; the orphan reconciler will reclaim it",
      );
    }
  }

  private async findEvent(eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true, suspendedAt: true, coverS3Key: true },
    });
    if (!event) throw this.eventNotFound(eventId);
    return event;
  }

  /**
   * Discards the intimate-image copies of the reports a committed delete
   * closed. The delete stands if that fails, so the failure is logged, not
   * thrown: a retry stops at the missing event and never gets here again. The
   * line names the reports because they no longer carry the event's id.
   */
  private async discardEvidence(eventId: string, reportIds: string[]): Promise<void> {
    try {
      await this.evidenceService.discardImages(reportIds);
    } catch (error) {
      this.logger.error(
        { err: error as Error, event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED, eventId, reportIds },
        "Discarding the evidence copies of an event's reports failed; the daily evidence job tries again",
      );
    }
  }

  /**
   * findEvent runs before the write, outside its transaction, so an
   * organizer's delete may have taken the event since: that is a 404 too.
   * Throwing inside a transaction rolls back the closures made with it.
   */
  private rethrowEventWrite(eventId: string, error: unknown): never {
    throw isRecordNotFound(error) ? this.eventNotFound(eventId) : error;
  }

  private eventNotFound(eventId: string): NotFoundException {
    return new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));
  }

  private closure(status: ReportStatus, closedReason: ReportClosedReason, moderatorId: string) {
    return {
      status,
      closedReason,
      closedByRole: ReportActorRole.PLATFORM,
      resolvedById: moderatorId,
      resolvedAt: new Date(),
    };
  }
}
