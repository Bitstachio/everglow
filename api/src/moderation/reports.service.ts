import { subject } from "@casl/ability";
import { accessibleBy } from "@casl/prisma";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  AccessLevel,
  AdminAuditAction,
  Event,
  EventAccess,
  NotificationType,
  PhotoStatus,
  Prisma,
  Report,
  ReportActorRole,
  ReportClosedReason,
  ReportEscalation,
  ReportEvidence,
  ReportHoldReason,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { AbilityFactory } from "src/casl/ability.factory";
import { authorize } from "src/casl/authorize";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { ApiException } from "src/common/errors/api.exception";
import { ALERT_EVENTS, ALERT_SEVERITY } from "src/common/logging/alert-events.constants";
import { DEFAULT_PAGE_SIZE } from "src/common/pagination/pagination.constants";
import { KEYSET_ORDER_BY, KeysetPage, keysetAfter, toKeysetPage } from "src/common/pagination/keyset-cursor";
import {
  lockedMemberPhotos,
  MEMBER_PHOTOS,
  type MemberPhotos,
  lockEventAndMember,
  removeMemberInTransaction,
} from "src/events/event-membership";
import { assertNotLastOrganizer } from "src/events/last-organizer";
import { eventWithCallerAccessInclude, LISTED_MEMBER } from "src/events/events.types";
import { WORKING_ORGANIZER } from "src/events/last-organizer";
import { NotificationsService } from "src/notifications/notifications.service";
import { deleteObjectWithDerivatives } from "src/photos/photo-object-deletion";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { removablePhotos } from "src/photos/removable-photos";
import { GALLERY_STATES, galleryStateOf } from "src/plans/plans.constants";
import { lockForTransaction, runExclusively } from "src/prisma/advisory-lock";
import { isForeignKeyViolation } from "src/prisma/prisma.errors";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { recordAdminAction } from "./admin-audit";
import { CreateReportDto } from "./dto/create-report.dto";
import { EvidenceService, EvidenceSnapshot } from "./evidence/evidence.service";
import { ListReportsQueryDto } from "./dto/list-reports-query.dto";
import { ShownReportsDto } from "./dto/resolve-report.dto";
import {
  REPORT_RESOLUTION_ACTIONS,
  RESOLUTION_CLOSED_REASON,
  RESOLUTION_STATUS,
  ReportResolutionAction,
  CHILD_SAFETY_HOLD_DAYS,
  NOT_JUDGED_ON_ITS_OWN,
  PLATFORM_ONLY_REPORT_REASONS,
  REPORT_DAILY_LIMIT_WINDOW_HOURS,
  REPORT_DISMISSAL_COOLDOWN_DAYS,
  SEVERE_REPORT_REASONS,
  STALE_REPORT_AFTER_HOURS,
  STALE_REPORT_SAMPLE_SIZE,
  reportHideThreshold,
  underReviewThreshold,
} from "./moderation.constants";
import { eventForPhotoVisibilityInclude } from "./moderation.types";
import { keepModeratorReports, withoutModeratorReports } from "./moderator-reports";
import {
  assertNoOwnReportWaits,
  assertNotAboutModerator,
  assertNotOwnCase,
  assertNotOwnEvent,
  findReportsAbout,
  isNobodyFree,
  isOwnEvent,
} from "./own-case";
import { PhotoVisibilityService } from "./photo-visibility.service";
import { EventLossDto } from "./platform/dto/event-loss.dto";
import { ShownBeforeDismissalDto } from "./platform/dto/platform-report-actions.dto";
import { NOTHING } from "./platform/event-loss";
import { assertNoMoreLost, assertNoNewerReport } from "./platform/shown-state";
import {
  closeReplacedReport,
  keepFormerOrganizers,
  NOT_REPLACED,
  reasonsReplacedBy,
  withReplacementOutcome,
} from "./replaced-reports";
import { findReportedEventIds, lockEventReports, lockEvents, writeFreeReports } from "./report-closure";
import {
  dismissedWithPicture,
  keepsNoOtherPicture,
  onDeletedPhoto,
  onSameCover,
  onSamePicture,
  removedWithPicture,
} from "./same-picture";
import {
  ageInDays,
  alertRemovalDeadlines,
  markReports,
  remindLongOpenReports,
  removalDueAtFor,
} from "./report-deadlines";
import {
  EscalatedReport,
  PLATFORM_ESCALATIONS,
  escalateToPlatform,
  escalationAlertFields,
  escalationLogName,
  logEscalations,
} from "./report-escalation";
import { REPORT_ACTIONS, REPORT_SUBJECT } from "./reports.abilities";
import { liftReviewWhenEventReportsSettled } from "./review-lift";

/** What a new report points at; `photoId` is set for PHOTO reports only. */
interface ReportTarget extends Pick<Report, "targetType" | "photoId" | "reportedUserId" | "pictureKey"> {
  eventId: string;
  /** The event's title now, kept on the report after the event is gone. */
  eventTitle: string;
}

/**
 * The reports on one target take turns: filing one, and dismissing them all.
 * For a person that goes for every event: a dismissal counts for the same
 * profile picture in each of them.
 */
const reportTargetLockKey = ({
  targetType,
  eventId,
  photoId,
  reportedUserId,
}: Pick<Report, "targetType" | "eventId" | "photoId" | "reportedUserId">): string =>
  `report-target:${targetType}:${targetType === ReportTargetType.MEMBER ? "" : eventId}:${photoId ?? reportedUserId ?? ""}`;

/** Facts about the target that decide whether a new report is escalated. */
interface EscalationContext {
  /** The reported user's place in the event; null when they are not a member or no longer exist. */
  reportedAccess: Pick<EventAccess, "userId" | "accessLevel"> | null;
  /** The event's hide threshold, for PHOTO reports. */
  hideThreshold?: number;
  /** An EVENT report: always the platform owner's to review. */
  targetIsEvent?: boolean;
  /** For an EVENT report, who set the event's current cover, if anyone. */
  coverUpdatedById?: string | null;
  /** For an EVENT report, the event's member count, which sets the under-review threshold. */
  memberCount?: number;
  /** For a MEMBER report, whether they have a profile picture, which organizers can't remove. */
  memberHasPicture?: boolean;
  /** The event's gallery has closed: organizers can no longer see its photos, so the platform handles it. */
  galleryClosed?: boolean;
}

export interface StaleReportCheckResult {
  /** Platform reports newly overdue this run: each is announced once. */
  stale: number;
  /** Reports the organizers left too long, moved to the platform this run. */
  movedToPlatform: number;
  /** Intimate-image reports 12 hours from their removal deadline, announced this run. */
  removalDueSoon: number;
  /** Intimate-image reports past their removal deadline, announced this run. */
  removalOverdue: number;
  /** OPEN reports over a week old announced again this run (weekly). */
  reminded: number;
  /** Set when another replica held the lock, so this one checked nothing. */
  ranElsewhere?: true;
}

// The stale check runs on one replica at a time (runExclusively): each one
// would otherwise read the same unannounced reports and page twice. The
// timeout is well past a run's length.
const STALE_CHECK_LOCK_KEY = "moderation:stale-reports";
const STALE_CHECK_LOCK_TIMEOUT_MS = 30 * 60_000;

/** How often a report is filed again because something changed under it, before the caller is asked to. */
const REPORT_TRIES = 3;

const isGalleryClosed = (event: Event): boolean => galleryStateOf(event) === GALLERY_STATES.CLOSED;

/** What the platform's audit log calls each verdict. */
const VERDICT_AUDIT_ACTION = {
  REMOVE_PHOTO: "REPORT_PHOTO_REMOVED",
  REMOVE_MEMBER: "REPORT_MEMBER_REMOVED",
  DISMISS: "REPORT_DISMISSED",
} as const satisfies Record<ReportResolutionAction, AdminAuditAction>;

/** How a failed step after the commit is logged (ReportsService.afterCommit). */
interface AfterCommitFailure {
  level: "warn" | "error";
  event: string;
  reportId: string;
  message: string;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilityFactory: AbilityFactory,
    private readonly photoVisibilityService: PhotoVisibilityService,
    private readonly s3Service: S3Service,
    private readonly photoPurgeService: PhotoPurgeService,
    private readonly evidenceService: EvidenceService,
    private readonly notifications: NotificationsService,
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  reportPhoto(photoId: string, callerId: string, dto: CreateReportDto): Promise<Report> {
    return this.untilFiled(() => this.filePhotoReport(photoId, callerId, dto));
  }

  reportMember(eventId: string, targetUserId: string, callerId: string, dto: CreateReportDto): Promise<Report> {
    return this.untilFiled(() => this.fileMemberReport(eventId, targetUserId, callerId, dto));
  }

  /**
   * A report about the event itself: its cover, title or description, or the
   * event as a whole. Any member may file one. It is always escalated and never
   * shown to the organizers, whose content it is about.
   */
  reportEvent(eventId: string, callerId: string, dto: CreateReportDto): Promise<Report> {
    return this.untilFiled(() => this.fileEventReport(eventId, callerId, dto));
  }

  /**
   * Files a report, from its first read on, until nothing it relies on has
   * changed in between. Each try answers as if the report had come a moment
   * later, such as with TARGET_NOT_A_MEMBER for someone removed meanwhile.
   */
  private async untilFiled(file: () => Promise<Report | null>): Promise<Report> {
    for (let tries = 0; tries < REPORT_TRIES; tries += 1) {
      const report = await file();
      if (report) return report;
    }
    throw new ApiException("REPORT_CHANGED_CONCURRENTLY");
  }

  private async filePhotoReport(photoId: string, callerId: string, dto: CreateReportDto): Promise<Report | null> {
    const photo = await this.prisma.photo.findUnique({
      where: { id: photoId },
      include: { event: { include: eventForPhotoVisibilityInclude(callerId) } },
    });
    // Unverified photos are invisible, same as in the photo read paths. The
    // event is read after the photo, and is null when it was deleted in between.
    if (!photo?.event || photo.status !== PhotoStatus.READY) {
      throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Photo", "ID", photoId));
    }

    await this.assertCanReportIn(photo.event, callerId);
    if (photo.addedById === callerId) throw new ApiException("CANNOT_REPORT_SELF");

    const target: ReportTarget = {
      eventId: photo.eventId,
      eventTitle: photo.event.title,
      targetType: ReportTargetType.PHOTO,
      photoId,
      reportedUserId: photo.addedById,
      // The photo says it all.
      pictureKey: "",
    };

    // A photo the caller cannot see (blocked, or already hidden from everyone)
    // does not exist for them and must not be reportable by id either. The one
    // exception is a photo hidden by their own open report: that is a repeat,
    // and it gets the report back, unless the new one takes its place.
    if (!(await this.photoVisibilityService.isVisibleTo(photoId, callerId, photo.event))) {
      const existing = await this.findOpenReport(callerId, target);
      if (existing && !reasonsReplacedBy(dto.reason).includes(existing.reason)) return existing;
      // None left: theirs may have been decided between the two reads, which shows the photo again.
      if (!existing && !(await this.photoVisibilityService.isVisibleTo(photoId, callerId, photo.event))) {
        throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Photo", "ID", photoId));
      }
    }

    const uploaderAccess = photo.addedById
      ? await this.prisma.eventAccess.findUnique({
          where: { userId_eventId: { userId: photo.addedById, eventId: photo.eventId } },
        })
      : null;

    return this.createReport(
      callerId,
      target,
      dto,
      {
        reportedAccess: uploaderAccess,
        hideThreshold: reportHideThreshold(photo.event._count.eventAccesses),
      },
      {
        objectS3Key: photo.s3Key,
        contentType: photo.contentType,
        sizeBytes: photo.sizeBytes,
        subjectUserId: photo.addedById,
      },
    );
  }

  private async fileMemberReport(
    eventId: string,
    targetUserId: string,
    callerId: string,
    dto: CreateReportDto,
  ): Promise<Report | null> {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: eventWithCallerAccessInclude(callerId),
    });
    if (!event) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));

    await this.assertCanReportIn(event, callerId);
    if (targetUserId === callerId) throw new ApiException("CANNOT_REPORT_SELF");

    const targetAccess = await this.prisma.eventAccess.findUnique({
      where: { userId_eventId: { userId: targetUserId, eventId }, ...LISTED_MEMBER },
      include: { user: { select: { details: { select: { avatarS3Key: true } } } } },
    });
    if (!targetAccess) throw new ApiException("TARGET_NOT_A_MEMBER", { userId: targetUserId, eventId });
    const picture = targetAccess.user.details?.avatarS3Key ?? null;
    // Without a picture there is no image to report.
    if (dto.reason === ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE && !picture) {
      throw new BadRequestException(
        RESPONSE_TEMPLATES.INVALID_VALUE(
          "reason",
          dto.reason,
          "used on a member only when they have a profile picture",
        ),
      );
    }

    const target: ReportTarget = {
      eventId,
      eventTitle: event.title,
      targetType: ReportTargetType.MEMBER,
      photoId: null,
      reportedUserId: targetUserId,
      pictureKey: picture ?? "",
    };

    return this.createReport(
      callerId,
      target,
      dto,
      { reportedAccess: targetAccess, memberHasPicture: picture !== null, galleryClosed: isGalleryClosed(event) },
      { objectS3Key: picture, subjectUserId: targetUserId },
    );
  }

  private async fileEventReport(eventId: string, callerId: string, dto: CreateReportDto): Promise<Report | null> {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: { ...eventWithCallerAccessInclude(callerId), _count: { select: { eventAccesses: true } } },
    });
    if (!event) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));

    await this.assertCanReportIn(event, callerId);

    const target: ReportTarget = {
      eventId,
      eventTitle: event.title,
      targetType: ReportTargetType.EVENT,
      photoId: null,
      reportedUserId: null,
      pictureKey: event.coverS3Key ?? "",
    };

    return this.createReport(
      callerId,
      target,
      dto,
      {
        reportedAccess: null,
        targetIsEvent: true,
        coverUpdatedById: event.coverUpdatedById,
        memberCount: event._count.eventAccesses,
        galleryClosed: isGalleryClosed(event),
      },
      // The cover is the one image an event report can be about.
      { objectS3Key: event.coverS3Key, subjectUserId: event.coverUpdatedById },
    );
  }

  async listReports(eventId: string, callerId: string, query: ListReportsQueryDto): Promise<KeysetPage<Report>> {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: eventWithCallerAccessInclude(callerId),
    });
    if (!event) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));

    const ability = await this.abilityFactory.createForCaller(callerId);
    // Listing is reading reports of the event; authorize against a prospective
    // row of a kind organizers review. The query below narrows to those kinds,
    // so reports about the event itself never appear here, and neither do
    // reports about the caller or their own photos.
    const prospectiveReport = subject(REPORT_SUBJECT, {
      eventId,
      event,
      targetType: ReportTargetType.PHOTO,
    } as unknown as Report);
    authorize(ability, REPORT_ACTIONS.READ, prospectiveReport, {
      isMember: event.eventAccesses.length > 0,
      refusal: "ORGANIZER_ONLY",
    });

    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const readable = accessibleBy(ability, REPORT_ACTIONS.READ).ofType(REPORT_SUBJECT) as Prisma.ReportWhereInput;
    const reports = await this.prisma.report.findMany({
      where: {
        AND: [
          { eventId, ...(query.status && (await this.shownAs(query.status, { AND: [{ eventId }, readable] }))) },
          readable,
          ...keysetAfter(query.cursor),
        ],
      },
      orderBy: KEYSET_ORDER_BY,
      take: limit + 1,
    });

    const page = toKeysetPage(reports, limit);
    return { ...page, items: await withReplacementOutcome(this.prisma, page.items) };
  }

  /** The reports with this status in an organizer's list, where a replaced one has another's. */
  private async shownAs(status: ReportStatus, reports: Prisma.ReportWhereInput): Promise<Prisma.ReportWhereInput> {
    const replaced = await this.prisma.report.findMany({
      where: { AND: [reports, { closedReason: ReportClosedReason.REPLACED }] },
    });
    const shown = (await withReplacementOutcome(this.prisma, replaced)).filter((report) => report.status === status);
    return { OR: [{ status, AND: NOT_REPLACED }, { id: { in: shown.map(({ id }) => id) } }] };
  }

  /**
   * Applies an organizer's decision to a report (docs/moderation.md, "Resolving
   * a report"). Every action closes all OPEN reports on the same target, so one
   * decision settles what several members reported. Those about a moderator are
   * decided one by one (keepModeratorReports): the rest of them go to the
   * platform.
   */
  async resolveReport(
    reportId: string,
    callerId: string,
    action: ReportResolutionAction,
    memberPhotos?: MemberPhotos,
    shown?: ShownReportsDto,
  ): Promise<Report> {
    if (memberPhotos && action !== REPORT_RESOLUTION_ACTIONS.REMOVE_MEMBER) {
      throw new BadRequestException(
        RESPONSE_TEMPLATES.INVALID_VALUE("photos", memberPhotos, "sent only with REMOVE_MEMBER"),
      );
    }

    const loaded = await this.prisma.report.findUnique({
      where: { id: reportId },
      include: { event: { include: eventWithCallerAccessInclude(callerId) } },
    });
    // A report whose event is gone is a record, not a queue item: it closed
    // before the event could be deleted, and nobody in an event can reach it.
    if (!loaded?.event) {
      throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Report", "ID", reportId));
    }
    const event = loaded.event;

    const ability = await this.abilityFactory.createForCaller(callerId);
    // Reports about the event itself are the platform's: organizers can't even
    // list them, so a member resolving one by id gets the bare 403.
    authorize(
      ability,
      REPORT_ACTIONS.UPDATE,
      subject(REPORT_SUBJECT, loaded),
      // Reports about the event itself, and child-safety and intimate-image
      // reports, are the platform's: an organizer gets the bare 403.
      loaded.targetType === ReportTargetType.EVENT || PLATFORM_ONLY_REPORT_REASONS.includes(loaded.reason)
        ? undefined
        : { isMember: event.eventAccesses.length > 0, refusal: "ORGANIZER_ONLY" },
    );

    // The platform's reports are the platform's (docs/moderation.md §3). An
    // organizer can't judge a report about themselves or their own photo, nor
    // one they filed, for instance before they were promoted.
    if (loaded.queue === ReportQueue.PLATFORM) throw new ApiException("REPORT_ESCALATED", { reportId });
    // A suspended event is read-only for its organizers (§8).
    if (event.suspendedAt) throw new ApiException("EVENT_SUSPENDED");
    if (loaded.reportedUserId === callerId || loaded.reporterId === callerId) {
      throw new ApiException("CANNOT_RESOLVE_OWN_REPORT", { reportId });
    }
    // Before the target checks: an earlier REMOVE_PHOTO took the photo with
    // it, and a repeat verdict is "already resolved", not "photo gone" (§3).
    // The guarded update below still settles a race between two organizers.
    if (loaded.status !== ReportStatus.OPEN) throw new ApiException("REPORT_ALREADY_RESOLVED", { reportId });

    const photo = await this.photoToRemove(loaded, action);
    const removedMemberId = action === REPORT_RESOLUTION_ACTIONS.REMOVE_MEMBER ? loaded.reportedUserId : null;
    if (action === REPORT_RESOLUTION_ACTIONS.REMOVE_MEMBER && !removedMemberId) {
      throw new ApiException("REPORTED_MEMBER_GONE", { reportId });
    }

    const resolution = {
      status: RESOLUTION_STATUS[action],
      closedReason: RESOLUTION_CLOSED_REASON[action],
      closedByRole: ReportActorRole.ORGANIZER,
      resolvedById: callerId,
      resolvedAt: new Date(),
    };
    const dismissing = action === REPORT_RESOLUTION_ACTIONS.DISMISS;

    // Only what this organizer may close: reports still with the organizers,
    // and, for a dismissal, not their own. A removal settles their own report
    // too, since what it was about is gone either way.
    const closable: Prisma.ReportWhereInput[] = [
      { id: { not: reportId } },
      { status: ReportStatus.OPEN },
      { queue: ReportQueue.ORGANIZERS },
      // `NOT reporterId = caller` would drop reports whose reporter is gone
      // (null), and leave them open: spell the null out.
      ...(dismissing ? [{ OR: [{ reporterId: null }, { reporterId: { not: callerId } }] }] : []),
    ];

    if (dismissing && SEVERE_REPORT_REASONS.includes(loaded.reason)) {
      return this.dismissSevere(loaded, callerId, this.sameTargetWhere(loaded, action), closable, shown);
    }

    const { resolved, closedReports, removedMember, movedReports, queued } = await this.prisma.$transaction(
      async (tx) => {
        await lockEventReports(tx, event.id);
        const photos = await lockedMemberPhotos(tx, event.id, memberPhotos ?? MEMBER_PHOTOS.KEEP);
        const sameTarget = this.sameTargetWhere(loaded, action, photos);
        // Before any report's row, as filing takes it: a repeat could wait for the row while this waits for the lock.
        if (dismissing && shown) await lockForTransaction(tx, reportTargetLockKey(loaded));
        // Guarded on OPEN and the queue so that, of two organizers acting at
        // once, one wins and the other is told, instead of both removing things.
        const [acted] = await tx.report.updateManyAndReturn({
          where: { id: reportId, status: ReportStatus.OPEN, queue: ReportQueue.ORGANIZERS },
          data: resolution,
        });
        if (!acted) throw new ApiException("REPORT_ALREADY_RESOLVED", { reportId });

        const kept = sameTarget ? await keepModeratorReports(tx, { AND: [...closable, sameTarget] }) : null;
        const closing = kept && (dismissing ? this.dismissedByOrganizer(kept.settled) : kept.settled);
        if (dismissing && closing && shown) await this.assertNoneUnread(tx, closing, shown);

        // A dismissal never closes a severe report: those go to the platform.
        const severeToPlatform =
          dismissing && kept
            ? await tx.report.findMany({
                where: { AND: [kept.settled, { reason: { in: [...SEVERE_REPORT_REASONS] } }] },
                select: { id: true },
              })
            : [];
        const moved = await escalateToPlatform(
          tx,
          severeToPlatform.map((report) => report.id),
          ReportEscalation.SEVERE_DISMISSED,
        );

        const others = closing ? await tx.report.updateMany({ where: closing, data: resolution }) : { count: 0 };

        // Rows first, inside the transaction; the photo's object goes after the
        // commit (below), as in an event delete.
        if (photo) await tx.photo.deleteMany({ where: { id: photo.id } });
        // The same removal as the participant endpoint: membership, ban, and
        // with DELETE the member's other photos in the event.
        const member = removedMemberId
          ? await removeMemberInTransaction(tx, {
              eventId: event.id,
              userId: removedMemberId,
              removedById: callerId,
              removedByRole: ReportActorRole.ORGANIZER,
              photos,
              excludePhotoIds: photo ? [photo.id] : [],
            }).catch((error: unknown) => this.rethrowMemberGone(error, reportId))
          : null;

        const queued = await this.notifyRemovals(tx, {
          eventId: event.id,
          reportId,
          photo,
          // Whoever was out already heard so then.
          removedMemberId: member?.alreadyRemoved ? null : removedMemberId,
        });
        return {
          resolved: acted,
          closedReports: others.count + 1,
          removedMember: member,
          movedReports: [...(kept?.moved ?? []), ...moved],
          queued,
        };
      },
    );
    if (queued > 0) this.notifications.kick();
    logEscalations(this.logger, movedReports, ReportEscalation.SEVERE_DISMISSED, { callerId });
    logEscalations(this.logger, removedMember?.reportsEscalated ?? [], ReportEscalation.TARGET_DELETED, { callerId });
    logEscalations(this.logger, removedMember?.filedReportsEscalated ?? [], ReportEscalation.SEVERE_DISMISSED, {
      callerId,
    });

    if (photo) await this.deletePhotoObject(photo, reportId);
    if (removedMember) {
      await this.photoPurgeService.purgeObjects(removedMember.photoKeys, {
        event: ALERT_EVENTS.EVENT_MEMBER_PHOTOS_PURGED,
        eventId: resolved.eventId,
        callerId,
        targetUserId: removedMemberId,
        reportId,
      });
    }

    this.logger.info(
      {
        event: "report.resolved",
        reportId,
        eventId: resolved.eventId,
        callerId,
        targetType: resolved.targetType,
        photoId: resolved.photoId,
        reportedUserId: resolved.reportedUserId,
        action,
        resolution: resolution.status,
        closedReason: resolution.closedReason,
        closedByRole: resolution.closedByRole,
        closedReports,
        removedPhotoId: photo?.id ?? null,
        removedMemberId,
        memberPhotos: removedMemberId ? (memberPhotos ?? MEMBER_PHOTOS.KEEP) : null,
        memberPhotosDeleted: removedMember?.photosDeleted ?? 0,
        audit: true,
      },
      "Report resolved",
    );

    return resolved;
  }

  /** What an organizer's dismissal closes of the reports it settles: the severe ones go to the platform (§3). */
  private dismissedByOrganizer(settled: Prisma.ReportWhereInput): Prisma.ReportWhereInput {
    return { AND: [settled, { reason: { notIn: [...SEVERE_REPORT_REASONS] } }] };
  }

  /**
   * Refuses an organizer's dismissal that would close a report filed after
   * their screen loaded: nobody has read it, and its reporter couldn't send it
   * again for days (§2). Severe ones and those about a moderator don't count,
   * since they go to the platform and are read there.
   *
   * Run it under the target's lock, or one could still be saved between this
   * check and the write that closes them all, and once the report itself is
   * known to be theirs to decide. Only reports they can list are compared, so
   * the refusal says nothing of the others.
   *
   * @param closing What that write closes.
   */
  private async assertNoneUnread(
    tx: Prisma.TransactionClient,
    closing: Prisma.ReportWhereInput,
    shown: ShownReportsDto,
  ): Promise<void> {
    const newest = await tx.report.findFirst({
      where: closing,
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    assertNoNewerReport(shown.newestTargetReportAt, newest?.createdAt ?? null);
  }

  /**
   * An organizer dismissing a severe report hands it to the platform instead
   * of closing it (docs/moderation.md §3): the photo stays hidden until the
   * platform has looked. Severe reports on the same target go with it; the
   * others are dismissed.
   */
  private async dismissSevere(
    loaded: Report,
    callerId: string,
    sameTarget: Prisma.ReportWhereInput | null,
    closable: Prisma.ReportWhereInput[],
    shown?: ShownReportsDto,
  ): Promise<Report> {
    const reportId = loaded.id;
    const { moved, dismissed, report } = await this.prisma.$transaction(async (tx) => {
      await lockEventReports(tx, loaded.eventId);
      // Before any report's row, as in resolveReport.
      if (shown) await lockForTransaction(tx, reportTargetLockKey(loaded));
      const kept = sameTarget ? await keepModeratorReports(tx, { AND: [...closable, sameTarget] }) : null;
      const closing = kept && this.dismissedByOrganizer(kept.settled);
      const severeOthers = kept
        ? await tx.report.findMany({
            where: { AND: [kept.settled, { reason: { in: [...SEVERE_REPORT_REASONS] } }] },
            select: { id: true },
          })
        : [];
      const escalated = await escalateToPlatform(
        tx,
        [reportId, ...severeOthers.map((report) => report.id)],
        ReportEscalation.SEVERE_DISMISSED,
      );
      // Guarded like a verdict: if the report itself didn't move, someone else
      // acted on it first.
      if (!escalated.some((report) => report.id === reportId)) {
        throw new ApiException("REPORT_ALREADY_RESOLVED", { reportId });
      }
      if (closing && shown) await this.assertNoneUnread(tx, closing, shown);

      const others = closing
        ? await tx.report.updateMany({
            where: closing,
            data: {
              status: ReportStatus.DISMISSED,
              closedReason: RESOLUTION_CLOSED_REASON.DISMISS,
              closedByRole: ReportActorRole.ORGANIZER,
              resolvedById: callerId,
              resolvedAt: new Date(),
            },
          })
        : { count: 0 };
      // Read before the commit: a read that failed after it would answer 500
      // for a saved verdict, and the retry would get 403 REPORT_ESCALATED.
      const report = await tx.report.findUniqueOrThrow({ where: { id: reportId } });
      return { moved: [...escalated, ...(kept?.moved ?? [])], dismissed: others.count, report };
    });

    logEscalations(this.logger, moved, ReportEscalation.SEVERE_DISMISSED, { callerId });
    this.logger.info(
      {
        event: "report.resolved",
        reportId,
        eventId: loaded.eventId,
        callerId,
        targetType: loaded.targetType,
        photoId: loaded.photoId,
        reportedUserId: loaded.reportedUserId,
        action: REPORT_RESOLUTION_ACTIONS.DISMISS,
        resolution: "ESCALATED",
        closedReports: dismissed,
        escalatedReports: moved.length,
        audit: true,
      },
      "Severe report dismissed by an organizer; moved to the platform",
    );

    return report;
  }

  /**
   * The hourly check (docs/moderation.md §3, §9), in two steps:
   *
   * 1. Reports the organizers have left OPEN for STALE_REPORT_AFTER_HOURS move
   *    to the platform (ORGANIZER_TIMEOUT).
   * 2. Platform reports waiting longer than that since they got there are
   *    announced once, in one `report.stale` line, and marked so the next run
   *    doesn't repeat them.
   * 3. Intimate-image reports are announced 12 hours before and after their
   *    48-hour removal deadline (alertRemovalDeadlines), and reports still
   *    OPEN a week after filing are announced again weekly
   *    (remindLongOpenReports).
   */
  async reportStaleReports(now: Date = new Date()): Promise<StaleReportCheckResult> {
    const run = await runExclusively(this.prisma, STALE_CHECK_LOCK_KEY, STALE_CHECK_LOCK_TIMEOUT_MS, () =>
      this.reportStaleReportsNow(now),
    );
    return run.ran
      ? run.result
      : { stale: 0, movedToPlatform: 0, removalDueSoon: 0, removalOverdue: 0, reminded: 0, ranElsewhere: true };
  }

  private async reportStaleReportsNow(now: Date): Promise<StaleReportCheckResult> {
    const cutoff = new Date(now.getTime() - STALE_REPORT_AFTER_HOURS * 60 * 60 * 1000);

    const moved = await writeFreeReports(
      this.prisma,
      { status: ReportStatus.OPEN, queue: ReportQueue.ORGANIZERS, createdAt: { lt: cutoff } },
      (tx, reportIds) => escalateToPlatform(tx, reportIds, ReportEscalation.ORGANIZER_TIMEOUT),
    );
    logEscalations(this.logger, moved, ReportEscalation.ORGANIZER_TIMEOUT);

    const overdue = {
      status: ReportStatus.OPEN,
      queue: ReportQueue.PLATFORM,
      escalatedAt: { lt: cutoff },
      overdueAlertedAt: null,
    };
    const [stale, oldest] = await Promise.all([
      this.prisma.report.count({ where: overdue }),
      this.prisma.report.findMany({
        where: overdue,
        orderBy: { escalatedAt: "asc" },
        take: STALE_REPORT_SAMPLE_SIZE,
        select: { id: true, eventId: true, escalatedAt: true, createdAt: true },
      }),
    ]);

    if (stale > 0) {
      this.logger.warn(
        {
          event: ALERT_EVENTS.REPORT_STALE,
          stale,
          staleAfterHours: STALE_REPORT_AFTER_HOURS,
          oldestEscalatedAt: oldest[0]?.escalatedAt,
          ageDays: oldest[0] ? ageInDays(oldest[0].createdAt, now) : null,
          reportIds: oldest.map((report) => report.id),
          eventIds: [...new Set(oldest.flatMap((report) => (report.eventId ? [report.eventId] : [])))],
          severity: ALERT_SEVERITY.TICKET,
          audit: true,
        },
        "Platform reports have waited longer than the response window",
      );
      await markReports(this.prisma, overdue, { overdueAlertedAt: now });
    }

    const deadlines = await alertRemovalDeadlines(this.prisma, this.logger, now);
    const reminded = await remindLongOpenReports(this.prisma, this.logger, now);

    return { stale, movedToPlatform: moved.length, ...deadlines, reminded };
  }

  /**
   * A platform moderator's verdict (docs/moderation.md §8): the organizer
   * verdicts, on any OPEN report in either queue. It closes every OPEN report on
   * the same target, whoever filed it and in whichever queue, with three
   * exceptions. A DISMISS leaves open the child-safety and intimate-image
   * reports filed for another reason than the one dismissed: each is its own
   * request, and gets its own decision. A removal leaves open the child-safety
   * ones, unless it is the verdict on one about the same photo or member. Both
   * leave open the intimate-image ones about a person, unless it is the verdict
   * on one that keeps the same profile picture (NOT_JUDGED_ON_ITS_OWN). And
   * every other report about a moderator stays open, whatever it is for
   * (keepModeratorReports). On a photo that is already gone, REMOVE_PHOTO
   * upholds the reports. A report about the event itself takes
   * DISMISS, or REMOVE_PHOTO when it is an intimate-image one: its image is the
   * event's cover, and this is the verdict on it. On a report about a person,
   * REMOVE_PHOTO removes the profile picture it keeps, and it counts, as a
   * DISMISS does, for the reports on that picture in every event. It needs
   * neither the event nor the account. Removing an intimate image
   * also deletes its evidence copy: only the hash is kept (§7). A moderator
   * never decides a report that is their own case (assertNotOwnCase).
   */
  async resolveAsPlatform(
    reportId: string,
    moderatorId: string,
    action: ReportResolutionAction,
    memberPhotos?: MemberPhotos,
    shown?: ShownBeforeDismissalDto,
  ): Promise<Report> {
    if (memberPhotos && action !== REPORT_RESOLUTION_ACTIONS.REMOVE_MEMBER) {
      throw new BadRequestException(
        RESPONSE_TEMPLATES.INVALID_VALUE("photos", memberPhotos, "sent only with REMOVE_MEMBER"),
      );
    }

    const loaded = await this.prisma.report.findUnique({
      where: { id: reportId },
      include: { evidence: { select: { objectS3Key: true, sha256: true, subjectUserId: true } } },
    });
    if (!loaded) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Report", "ID", reportId));
    const refusal = () => new ApiException("CANNOT_RESOLVE_OWN_REPORT", { reportId });
    await assertNotAboutModerator(this.prisma, moderatorId, loaded, refusal);
    if (loaded.status !== ReportStatus.OPEN) throw new ApiException("REPORT_ALREADY_RESOLVED", { reportId });
    const removesCover =
      action === REPORT_RESOLUTION_ACTIONS.REMOVE_PHOTO &&
      loaded.targetType === ReportTargetType.EVENT &&
      loaded.reason === ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE;
    if (loaded.targetType === ReportTargetType.EVENT && action !== REPORT_RESOLUTION_ACTIONS.DISMISS && !removesCover) {
      throw new BadRequestException(
        RESPONSE_TEMPLATES.INVALID_VALUE(
          "action",
          action,
          "DISMISS for a report about the event itself, or REMOVE_PHOTO when it reports an intimate image",
        ),
      );
    }
    // The cover as it was when reported. An organizer may have replaced it
    // since: then only its evidence is left, and the event's cover now stays.
    const reportedCover = removesCover ? (loaded.evidence?.objectS3Key ?? null) : null;
    // Without its key but with a hash, the image was removed under another report (EvidenceService.discardImages):
    // this one is right too, and there is nothing left to remove for it.
    if (removesCover && !reportedCover && !loaded.evidence?.sha256) {
      throw new ApiException("REPORTED_PHOTO_GONE", { reportId });
    }
    // The profile picture as it was when reported, by the same rules as a cover. One that keeps none has nothing to
    // remove, but an intimate-image report had one when it was filed, so it can be upheld whatever is left of it.
    const removesPicture =
      action === REPORT_RESOLUTION_ACTIONS.REMOVE_PHOTO && loaded.targetType === ReportTargetType.MEMBER;
    const reportedPicture = removesPicture ? (loaded.evidence?.objectS3Key ?? null) : null;
    const keepsPicture = loaded.evidence?.objectS3Key || loaded.evidence?.sha256;
    if (removesPicture && !keepsPicture && loaded.reason !== ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE) {
      throw new ApiException("REPORTED_PHOTO_GONE", { reportId });
    }

    const removes = action !== REPORT_RESOLUTION_ACTIONS.DISMISS;
    const photo =
      removes && loaded.targetType === ReportTargetType.PHOTO && loaded.photoId
        ? await this.prisma.photo.findUnique({
            where: { id: loaded.photoId },
            select: { id: true, s3Key: true, addedById: true },
          })
        : null;
    const removedMemberId = action === REPORT_RESOLUTION_ACTIONS.REMOVE_MEMBER ? loaded.reportedUserId : null;
    if (action === REPORT_RESOLUTION_ACTIONS.REMOVE_MEMBER && (!removedMemberId || !loaded.eventId)) {
      throw new ApiException("REPORTED_MEMBER_GONE", { reportId });
    }

    const resolution = {
      status: RESOLUTION_STATUS[action],
      closedReason: RESOLUTION_CLOSED_REASON[action],
      closedByRole: ReportActorRole.PLATFORM,
      resolvedById: moderatorId,
      resolvedAt: new Date(),
    };

    const settledWithIt = this.settledWithPlatformVerdict(loaded, action, memberPhotos, reportedCover);
    // Removing a member can settle the reports they filed too (§6).
    const filedByRemoved = removedMemberId ? { eventId: loaded.eventId, reporterId: removedMemberId } : null;

    // The member may have filed one about the moderator, so nobody can be removed while one waits.
    if (removedMemberId) await assertNoOwnReportWaits(this.prisma, moderatorId, { eventId: loaded.eventId });
    let reviewLiftedFrom: Date | null = null;
    let movedReports: EscalatedReport[] = [];
    // What a verdict on a person's picture closes can be in several events (settledWithPlatformVerdict).
    const isAcrossEvents =
      loaded.targetType === ReportTargetType.MEMBER && action !== REPORT_RESOLUTION_ACTIONS.REMOVE_MEMBER;
    const { resolved, closedIds, removedMember, imageRemoved, queued } = await this.prisma.$transaction(async (tx) => {
      // Before any report row: the organizers' own routes take this lock first too.
      if (removedMemberId) await assertNotLastOrganizer(tx, loaded.eventId!, removedMemberId);
      if (isAcrossEvents && settledWithIt) {
        await lockEvents(tx, { reports: [loaded.eventId, ...(await findReportedEventIds(tx, settledWithIt))] });
      } else {
        await lockEventReports(tx, loaded.eventId);
      }
      // Only what this verdict closes: a report it leaves open is no part of the case.
      const closedWithIt = settledWithIt && (await withoutModeratorReports(tx, settledWithIt));
      const reports = { OR: [{ id: reportId }, closedWithIt, filedByRemoved].filter((where) => where !== null) };
      await (loaded.targetType === ReportTargetType.EVENT && loaded.eventId
        ? assertNotOwnEvent(tx, moderatorId, loaded.eventId, reports, refusal)
        : assertNotOwnCase(tx, moderatorId, reports, refusal));

      if (!removes && shown) {
        // A report on a photo or a member is filed under this lock alone. Without it, one could still be
        // saved between this check and the write that closes them all.
        await lockForTransaction(tx, reportTargetLockKey(loaded));
        assertNoNewerReport(shown.newestTargetReportAt, await this.newestTargetReportAt(loaded, moderatorId, tx));
        // More goes than the page warned of when the gallery has closed or the last member has left since.
        assertNoMoreLost(shown.loss ?? NOTHING, (await this.lossIfDismissed(loaded, moderatorId, tx)) ?? NOTHING);
      }

      const [acted] = await tx.report.updateManyAndReturn({
        where: { id: reportId, status: ReportStatus.OPEN },
        data: resolution,
      });
      if (!acted) throw new ApiException("REPORT_ALREADY_RESOLVED", { reportId });

      const kept = settledWithIt ? await keepModeratorReports(tx, settledWithIt) : null;
      movedReports = kept?.moved ?? [];
      const others = kept
        ? await tx.report.updateManyAndReturn({ where: kept.settled, data: resolution, select: { id: true } })
        : [];

      const reportedPhoto = photo ? await tx.photo.deleteMany({ where: { id: photo.id } }) : { count: 0 };
      const member = removedMemberId
        ? await removeMemberInTransaction(tx, {
            eventId: loaded.eventId!,
            userId: removedMemberId,
            removedById: moderatorId,
            removedByRole: ReportActorRole.PLATFORM,
            photos: memberPhotos ?? MEMBER_PHOTOS.KEEP,
            excludePhotoIds: photo ? [photo.id] : [],
          }).catch((error: unknown) => this.rethrowMemberGone(error, reportId))
        : null;

      // Dismissing the last OPEN event report ends the review it caused (§4).
      if (!removes && loaded.targetType === ReportTargetType.EVENT && loaded.eventId) {
        reviewLiftedFrom = await liftReviewWhenEventReportsSettled(tx, loaded.eventId);
      }

      const cover =
        reportedCover && loaded.eventId
          ? await tx.event.updateMany({
              where: { id: loaded.eventId, coverS3Key: reportedCover },
              data: { coverS3Key: null, coverSha256: null, coverUpdatedById: null },
            })
          : { count: 0 };
      // Only that picture: one they have set since stays, as a new cover does.
      const picture =
        reportedPicture && loaded.reportedUserId
          ? await tx.userDetails.updateMany({
              where: { userId: loaded.reportedUserId, avatarS3Key: reportedPicture },
              data: { avatarS3Key: null, avatarSha256: null },
            })
          : { count: 0 };

      const closedIds = [reportId, ...others.map((other) => other.id)];
      await recordAdminAction(tx, {
        action: VERDICT_AUDIT_ACTION[action],
        actorId: moderatorId,
        reportId,
        eventId: loaded.eventId,
        targetUserId: removedMemberId,
        details: {
          closedReports: closedIds.length,
          deletedPhotos: reportedPhoto.count + (member?.photosDeleted ?? 0),
          reviewLifted: reviewLiftedFrom !== null,
        },
      });

      return {
        resolved: acted,
        closedIds,
        removedMember: member,
        imageRemoved: cover.count + picture.count > 0,
        queued: loaded.eventId
          ? await this.notifyRemovals(tx, {
              eventId: loaded.eventId,
              reportId,
              photo,
              // Whoever was out already heard so then.
              removedMemberId: member?.alreadyRemoved ? null : removedMemberId,
            })
          : 0,
      };
    });
    if (queued > 0) this.notifications.kick();
    if (reviewLiftedFrom) this.logReviewLiftedByDismissal(loaded.eventId!, moderatorId, reviewLiftedFrom, reportId);

    logEscalations(this.logger, movedReports, ReportEscalation.TARGET_IS_MODERATOR, { moderatorId });
    logEscalations(this.logger, removedMember?.reportsEscalated ?? [], ReportEscalation.TARGET_DELETED, {
      moderatorId,
    });
    logEscalations(this.logger, removedMember?.filedReportsEscalated ?? [], ReportEscalation.SEVERE_DISMISSED, {
      moderatorId,
    });

    if (photo) await this.deletePhotoObject(photo, reportId);
    // Before the discard below: the evidence copy made here is what hashes the image.
    if (reportedCover && imageRemoved) {
      await this.deleteDisplayImage(reportedCover, reportId, "report.cover_object_retained");
    }
    if (reportedPicture && imageRemoved) {
      await this.deleteDisplayImage(reportedPicture, reportId, "report.avatar_object_retained");
    }
    if (removedMember) {
      await this.photoPurgeService.purgeObjects(removedMember.photoKeys, {
        event: ALERT_EVENTS.EVENT_MEMBER_PHOTOS_PURGED,
        eventId: resolved.eventId,
        moderatorId,
        targetUserId: removedMemberId,
        reportId,
      });
    }
    // When an intimate-image report is among those closed, every copy of its image goes,
    // but for held and child-safety reports (EvidenceService.discardImages).
    if (removes) {
      await this.afterCommit(() => this.evidenceService.discardImages(closedIds), {
        level: "error",
        event: ALERT_EVENTS.REPORT_EVIDENCE_COPY_FAILED,
        reportId,
        message: "Discarding the evidence copies after the verdict failed; the daily evidence job tries again",
      });
    }

    this.logger.info(
      {
        event: "report.resolved",
        reportId,
        eventId: resolved.eventId,
        moderatorId,
        targetType: resolved.targetType,
        photoId: resolved.photoId,
        reportedUserId: resolved.reportedUserId,
        action,
        resolution: resolution.status,
        closedReason: resolution.closedReason,
        closedByRole: resolution.closedByRole,
        closedReports: closedIds.length,
        removedPhotoId: photo?.id ?? null,
        coverRemoved: removesCover && imageRemoved,
        pictureRemoved: removesPicture && imageRemoved,
        removedMemberId,
        audit: true,
      },
      "Report resolved by the platform",
    );

    return resolved;
  }

  /**
   * What would be deleted for good, soon after a platform moderator dismissed
   * the report, because nothing holds it any more: the close job
   * empties a closed gallery of what no OPEN report or review needs, and the
   * daily evidence job deletes an event nobody is in (docs/moderation.md §7).
   * A dismissal says nothing of this itself; the other verdicts delete what
   * they name.
   *
   * Null for a closed report, and for one that is about the moderator who asks
   * or about an event that is their own case: the loss depends on the event's other reports, which may be about
   * them too and not theirs to know of. Whoever may dismiss it is always told.
   */
  async lossIfDismissed(
    report: Report & { evidence: Pick<ReportEvidence, "objectS3Key" | "subjectUserId"> | null },
    moderatorId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<EventLossDto | null> {
    const { eventId } = report;
    if (report.status !== ReportStatus.OPEN) return null;
    if ((await findReportsAbout(db, moderatorId, [report])).size > 0) return null;
    const onTarget = this.settledWithPlatformVerdict(report, REPORT_RESOLUTION_ACTIONS.DISMISS);
    const settled = onTarget && (await withoutModeratorReports(db, onTarget));
    if (report.targetType === ReportTargetType.EVENT && eventId) {
      const closed = { OR: [{ id: report.id }, ...(settled ? [settled] : [])] };
      if (await isOwnEvent(db, moderatorId, eventId, closed)) return null;
    }

    const others = settled ? await db.report.findMany({ where: settled, select: { id: true, eventId: true } }) : [];
    const reportIds = [report.id, ...others.map(({ id }) => id)];
    // More than one only for a person's picture (settledOnPicture).
    const eventIds = new Set([eventId, ...others.map((other) => other.eventId)].filter((id) => id !== null));
    let loss: EventLossDto = NOTHING;
    for (const id of eventIds) {
      const { photos, event } = await this.lossInEvent(db, id, reportIds, report.targetType);
      loss = { photos: loss.photos + photos, event: loss.event || event };
    }
    return loss;
  }

  /** What closing these reports would delete in one event. */
  private async lossInEvent(
    db: Prisma.TransactionClient,
    eventId: string,
    reportIds: string[],
    reportedType: ReportTargetType,
  ): Promise<EventLossDto> {
    const event = await db.event.findUnique({
      where: { id: eventId },
      select: {
        galleryOpensAt: true,
        galleryClosesAt: true,
        galleryClosedAt: true,
        underReviewAt: true,
        _count: { select: { eventAccesses: true } },
      },
    });
    if (!event) return NOTHING;
    const closed = galleryStateOf(event) === GALLERY_STATES.CLOSED;
    const memberless = event._count.eventAccesses === 0;
    if (!closed && !memberless) return NOTHING;

    const open = await db.report.findMany({
      where: { eventId, status: ReportStatus.OPEN },
      select: { id: true, targetType: true },
    });
    const left = open.filter(({ id }) => !reportIds.includes(id));
    // As liftReviewWhenEventReportsSettled decides it, once the dismissal is saved.
    const endsReview =
      reportedType === ReportTargetType.EVENT && !left.some(({ targetType }) => targetType === ReportTargetType.EVENT);
    const eventGoes = memberless && left.length === 0 && (endsReview || !event.underReviewAt);
    if (!closed && !eventGoes) return NOTHING;

    const photos = await db.photo.count({
      where: {
        eventId,
        AND: [
          eventGoes ? {} : removablePhotos({ reportIds, review: endsReview }),
          // What the close job is about to delete anyway isn't this decision's doing.
          closed ? { NOT: removablePhotos() } : {},
        ],
      },
    });
    return { photos, event: eventGoes };
  }

  /**
   * When the newest report that a platform dismissal of this one would close
   * was filed, itself included. A page sends it back, so that none is
   * dismissed that nobody has read.
   *
   * Null for a closed report, and for one about the moderator who asks: it
   * would tell them that somebody reported them again.
   */
  async newestTargetReportAt(
    report: Report & { evidence: Pick<ReportEvidence, "objectS3Key" | "subjectUserId"> | null },
    moderatorId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Date | null> {
    if (report.status !== ReportStatus.OPEN) return null;
    if ((await findReportsAbout(db, moderatorId, [report])).size > 0) return null;

    const settled = this.settledWithPlatformVerdict(report, REPORT_RESOLUTION_ACTIONS.DISMISS);
    if (!settled) return report.createdAt;
    const others = await withoutModeratorReports(db, settled);
    const newest = await db.report.findFirst({
      where: { OR: [{ id: report.id }, others] },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    return newest?.createdAt ?? null;
  }

  /**
   * The other OPEN reports a platform verdict closes with the report itself
   * (resolveAsPlatform), but for those about a moderator, which the caller
   * leaves out. Null when there is nothing else to close.
   */
  private settledWithPlatformVerdict(
    report: Report & { evidence: Pick<ReportEvidence, "objectS3Key"> | null },
    action: ReportResolutionAction,
    memberPhotos?: MemberPhotos,
    reportedCover: string | null = null,
  ): Prisma.ReportWhereInput | null {
    const onTarget = this.settledOnTarget(report, action, memberPhotos, reportedCover);
    const onPicture = this.settledOnPicture(report, action);
    if (!onTarget && !onPicture) return null;
    return {
      AND: [
        { id: { not: report.id } },
        { status: ReportStatus.OPEN },
        ...(onTarget && onPicture ? [{ OR: [{ AND: onTarget }, onPicture] }] : (onTarget ?? [onPicture!])),
      ],
    };
  }

  /**
   * What a verdict on a person's profile picture settles besides the reports in
   * the same event: those that keep that picture, in every event. A DISMISS of
   * a nudity or intimate-image report counts for the ones with the same reason.
   * Removing the picture answers the nudity reports on it, and the
   * intimate-image ones when it is the verdict on one: any other verdict would
   * call the picture an intimate image though nobody judged that. A
   * child-safety report can be about what the person does, so none closes with
   * another event's.
   */
  private settledOnPicture(
    report: Report & { evidence: Pick<ReportEvidence, "objectS3Key"> | null },
    action: ReportResolutionAction,
  ): Prisma.ReportWhereInput | null {
    if (action === REPORT_RESOLUTION_ACTIONS.REMOVE_MEMBER) return null;
    if (action === REPORT_RESOLUTION_ACTIONS.DISMISS) return dismissedWithPicture(report);
    return removedWithPicture(report);
  }

  /** The reports a verdict settles with the photo, the cover, or the member in the event that the report is about. */
  private settledOnTarget(
    report: Report & { evidence: Pick<ReportEvidence, "objectS3Key"> | null },
    action: ReportResolutionAction,
    memberPhotos: MemberPhotos | undefined,
    reportedCover: string | null,
  ): Prisma.ReportWhereInput[] | null {
    // Removing a person's picture says nothing about what else they are reported for.
    if (report.targetType === ReportTargetType.MEMBER && action === REPORT_RESOLUTION_ACTIONS.REMOVE_PHOTO) return null;
    // REMOVE_MEMBER still settles the member reports about them too (§3, §8).
    const goneObject = onDeletedPhoto(report);
    const sameCover = reportedCover ? onSameCover(report.eventId, reportedCover) : null;
    const sameTarget =
      goneObject && action !== REPORT_RESOLUTION_ACTIONS.REMOVE_MEMBER
        ? goneObject
        : (sameCover ?? this.sameTargetWhere(report, action, memberPhotos, goneObject));

    if (!sameTarget) return null;

    // An intimate-image report about a person is about the picture they had
    // then. A verdict on it settles the ones that keep the same picture (a
    // DISMISS in settledOnPicture), and leaves open one that keeps another,
    // which nobody looked at. With no key to compare, on either side, that
    // isn't known, so they stay open too.
    const aboutPicture =
      report.targetType === ReportTargetType.MEMBER && report.reason === ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE;
    const samePicture = aboutPicture ? onSamePicture(report, [ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE]) : null;
    const judgedOnTheirOwn = PLATFORM_ONLY_REPORT_REASONS.filter((reason) => aboutPicture || reason !== report.reason);
    // The photo or the member itself: a verdict on one child-safety report says
    // nothing about another of the member's photos, which nobody looked at.
    const childSafety =
      report.reason === ReportReason.CHILD_SAFETY
        ? (goneObject ?? this.sameTargetWhere(report, REPORT_RESOLUTION_ACTIONS.DISMISS))
        : null;
    const sameMatter = childSafety ? { ...childSafety, reason: ReportReason.CHILD_SAFETY } : samePicture;
    if (action === REPORT_RESOLUTION_ACTIONS.DISMISS) {
      const samePictureOrNone = report.targetType === ReportTargetType.MEMBER ? [keepsNoOtherPicture(report)] : [];
      return [sameTarget, { reason: { notIn: judgedOnTheirOwn } }, ...samePictureOrNone];
    }
    return [sameTarget, { OR: [NOT_JUDGED_ON_ITS_OWN, ...(sameMatter ? [sameMatter] : [])] }];
  }

  /** The ban a removal writes can't point at an account that was deleted since the report was read. */
  private rethrowMemberGone(error: unknown, reportId: string): never {
    throw isForeignKeyViolation(error) ? new ApiException("REPORTED_MEMBER_GONE", { reportId }) : error;
  }

  /**
   * The photo a resolution deletes: the reported photo for REMOVE_PHOTO, and
   * for REMOVE_MEMBER too when the report is about a photo, since closing its
   * reports would otherwise make it visible again.
   */
  private async photoToRemove(
    report: Report,
    action: ReportResolutionAction,
  ): Promise<{ id: string; s3Key: string; addedById: string | null } | null> {
    if (action === REPORT_RESOLUTION_ACTIONS.REMOVE_PHOTO && report.targetType !== ReportTargetType.PHOTO) {
      throw new BadRequestException(RESPONSE_TEMPLATES.INVALID_VALUE("action", action, "used on photo reports only"));
    }
    if (action === REPORT_RESOLUTION_ACTIONS.DISMISS || report.targetType !== ReportTargetType.PHOTO) return null;

    const photo = report.photoId
      ? await this.prisma.photo.findUnique({
          where: { id: report.photoId },
          select: { id: true, s3Key: true, addedById: true },
        })
      : null;
    if (!photo && action === REPORT_RESOLUTION_ACTIONS.REMOVE_PHOTO) {
      throw new ApiException("REPORTED_PHOTO_GONE", { reportId: report.id });
    }
    return photo;
  }

  /**
   * The other OPEN reports one decision settles: every report on the same
   * photo, or for REMOVE_MEMBER the reports about that member in the event.
   * Null when the target is gone and only the report acted on can close.
   *
   * REMOVE_MEMBER with DELETE settles everything about the member, photos
   * included, since the photos go too. With KEEP (the default) their photos
   * stay, so only member reports close, plus the reported photo's when the
   * report is about a photo, since the verdict deletes that one: closing the
   * reports on a photo that stays would show it again to everyone it was
   * hidden from (docs/moderation.md §3, §5).
   */
  private sameTargetWhere(
    report: Report,
    action: ReportResolutionAction,
    memberPhotos: MemberPhotos = MEMBER_PHOTOS.KEEP,
    goneObject: Prisma.ReportWhereInput | null = null,
  ): Prisma.ReportWhereInput | null {
    if (action === REPORT_RESOLUTION_ACTIONS.REMOVE_MEMBER) {
      if (!report.reportedUserId) return null;
      const aboutMember = { eventId: report.eventId, reportedUserId: report.reportedUserId };
      if (memberPhotos === MEMBER_PHOTOS.DELETE) return aboutMember;
      const deletedPhoto = report.targetType === ReportTargetType.PHOTO && report.photoId ? report.photoId : null;
      const reportedPhoto = deletedPhoto ? [{ photoId: deletedPhoto }] : goneObject ? [goneObject] : [];
      return { ...aboutMember, OR: [{ targetType: ReportTargetType.MEMBER }, ...reportedPhoto] };
    }
    if (report.targetType === ReportTargetType.PHOTO) {
      return report.photoId ? { photoId: report.photoId } : null;
    }
    // Once the event is deleted, nothing says which reports came from the same one.
    return report.reportedUserId && report.eventId
      ? { eventId: report.eventId, targetType: ReportTargetType.MEMBER, reportedUserId: report.reportedUserId }
      : null;
  }

  // Best effort, like the event delete purge: the row is gone, so what is left
  // at stake is storage cost, which the S3 orphan reconciler also covers.
  private async deletePhotoObject(photo: { id: string; s3Key: string }, reportId: string): Promise<void> {
    try {
      // Copied to evidence first; a failed copy keeps the original, and its
      // derived copies, for the evidence job.
      const { deletable } = await this.evidenceService.preserveBeforeDelete([photo.s3Key]);
      if (deletable.length > 0) await deleteObjectWithDerivatives(this.s3Service, photo.s3Key);
    } catch (error) {
      this.logger.warn(
        { err: error as Error, event: "report.photo_object_retained", reportId, photoId: photo.id },
        "Removed photo's object could not be deleted from S3; the orphan reconciler will reclaim it",
      );
    }
  }

  // As deletePhotoObject; a cover or a profile picture has no derived copies.
  private async deleteDisplayImage(
    s3Key: string,
    reportId: string,
    event: "report.cover_object_retained" | "report.avatar_object_retained",
  ): Promise<void> {
    try {
      const { deletable } = await this.evidenceService.preserveBeforeDelete([s3Key]);
      if (deletable.length > 0) await this.s3Service.deleteObject(s3Key);
    } catch (error) {
      this.logger.warn(
        { err: error as Error, event, reportId },
        "Removed cover's or profile picture's object could not be deleted from S3; the orphan reconciler will reclaim it",
      );
    }
  }

  private async assertCanReportIn(event: Event & { eventAccesses: EventAccess[] }, callerId: string): Promise<void> {
    const ability = await this.abilityFactory.createForCaller(callerId);
    // The report does not exist yet, so authorize against a prospective row.
    const prospectiveReport = subject(REPORT_SUBJECT, {
      eventId: event.id,
      reporterId: callerId,
      event,
    } as unknown as Report);
    authorize(ability, REPORT_ACTIONS.CREATE, prospectiveReport);
  }

  /** The caller's reports on the target, of any status. */
  private callersReportsOn(callerId: string, target: ReportTarget): Prisma.ReportWhereInput {
    return {
      reporterId: callerId,
      eventId: target.eventId,
      targetType: target.targetType,
      // A photo is identified by its id alone; its uploader may have changed to null since.
      ...(target.photoId ? { photoId: target.photoId } : { reportedUserId: target.reportedUserId }),
    };
  }

  /**
   * The caller's OPEN report on the target and the picture it has now, if any:
   * the row the partial unique indexes protect. One on an earlier picture is
   * another report, since nobody would look at this picture for it.
   */
  private callersOpenReportOn(callerId: string, target: ReportTarget): Prisma.ReportWhereInput {
    return {
      ...this.callersReportsOn(callerId, target),
      pictureKey: target.pictureKey,
      status: ReportStatus.OPEN,
    };
  }

  private findOpenReport(callerId: string, target: ReportTarget): Promise<Report | null> {
    return this.prisma.report.findFirst({ where: this.callersOpenReportOn(callerId, target) });
  }

  /**
   * Refuses a report on a target the caller's earlier report on was dismissed
   * less than REPORT_DISMISSAL_COOLDOWN_DAYS ago (docs/moderation.md §2), by
   * an organizer or the platform, or by removing the caller from the event.
   * Otherwise a dismissed report could come straight back, hide the photo
   * again, and wait out the organizers' 24 hours to reach the platform.
   * Child-safety and intimate-image reports are never refused: they go to
   * the platform, which is the one judging them anyway. Returns the caller's
   * OPEN report on the target instead of refusing when they have one.
   */
  private async checkDismissalCooldown(
    callerId: string,
    target: ReportTarget,
    reason: ReportReason,
  ): Promise<Report | null> {
    if (PLATFORM_ONLY_REPORT_REASONS.includes(reason)) return null;

    const since = new Date(Date.now() - REPORT_DISMISSAL_COOLDOWN_DAYS * 24 * 60 * 60 * 1000);
    const dismissed = await this.prisma.report.findFirst({
      where: { ...this.callersReportsOn(callerId, target), status: ReportStatus.DISMISSED, resolvedAt: { gte: since } },
      select: { id: true, status: true },
    });
    if (dismissed?.status !== ReportStatus.DISMISSED) return null;
    // A repeat while the caller has an OPEN report on the target returns that
    // report (§2), even when an older one of theirs was dismissed: the OPEN
    // one was filed since with a reason the cooldown doesn't hold back.
    const open = await this.findOpenReport(callerId, target);
    if (open) return open;
    throw new ApiException("REPORT_RECENTLY_DISMISSED", { days: REPORT_DISMISSAL_COOLDOWN_DAYS });
  }

  /**
   * Refuses the caller's new report when it is one more than REPORT_DAILY_LIMIT
   * in the event in the last REPORT_DAILY_LIMIT_WINDOW_HOURS. Call it in the
   * report's transaction, after the insert: a repeat inserts nothing, so it
   * never gets here, and a refusal takes the new row back with it.
   */
  private async assertWithinDailyLimit(tx: Prisma.TransactionClient, callerId: string, eventId: string): Promise<void> {
    const limit = this.configService.getOrThrow<number>("moderation.reportDailyLimit");
    const since = new Date(Date.now() - REPORT_DAILY_LIMIT_WINDOW_HOURS * 60 * 60 * 1000);
    const filed = await tx.report.count({
      where: {
        reporterId: callerId,
        eventId,
        createdAt: { gt: since },
        reason: { notIn: [...PLATFORM_ONLY_REPORT_REASONS] },
      },
    });
    if (filed > limit) throw new ApiException("REPORT_DAILY_LIMIT_REACHED", { limit });
  }

  /**
   * Saves the report, or answers null when something it points at was deleted
   * since the caller read it: the photo, its uploader, the member, the event.
   */
  private async createReport(
    callerId: string,
    target: ReportTarget,
    dto: CreateReportDto,
    context: EscalationContext,
    snapshot: EvidenceSnapshot,
  ): Promise<Report | null> {
    try {
      return await this.saveReport(callerId, target, dto, context, snapshot);
    } catch (error) {
      if (isForeignKeyViolation(error)) return null;
      throw error;
    }
  }

  /**
   * Creates the report with its evidence snapshot, or returns the caller's
   * OPEN report on the same target, unless the new one is for a graver reason
   * and takes its place (reasonsReplacedBy). The partial unique indexes are
   * the only duplicate check, on purpose: a lookup before the insert would
   * still lose to a concurrent submission. Null when what it is about has
   * changed since it was read (isAsRead), or the OPEN report was decided before
   * it was looked up.
   */
  private async saveReport(
    callerId: string,
    target: ReportTarget,
    dto: CreateReportDto,
    context: EscalationContext,
    snapshot: EvidenceSnapshot,
  ): Promise<Report | null> {
    const openRepeat = await this.checkDismissalCooldown(callerId, target, dto.reason);
    if (openRepeat) return openRepeat;

    // Where it starts is decided before the insert, from facts known now: a
    // report about the event, about an organizer, for nudity about someone with a
    // profile picture, or in a closed gallery is the platform's from the start
    // (docs/moderation.md §3).
    const routing = await this.routingReasonsFor(dto.reason, target.eventId, context);
    const toPlatform =
      routing.some((reason) => PLATFORM_ESCALATIONS.includes(reason)) ||
      (dto.reason === ReportReason.NUDITY_OR_SEXUAL && context.memberHasPicture === true);

    // `skipDuplicates` is ON CONFLICT DO NOTHING: of two submissions exactly
    // one inserts, and the other gets no row back instead of a unique
    // violation to catch. The snapshot is written in the same transaction, so
    // no report exists without one (docs/moderation.md §7).
    //
    // What the report tips over and the pushes about it are written with it
    // too: all of it is saved or none, and a caller who gets a 500 can retry.
    // Reports on one target take turns, so each counts every one before it. So
    // do one member's in an event, for the daily limit.
    const isLimited = !PLATFORM_ONLY_REPORT_REASONS.includes(dto.reason);
    const mayReplace = reasonsReplacedBy(dto.reason).length > 0;
    const saved = await this.prisma.$transaction(async (tx) => {
      // A report about the event takes turns with its organizers leaving it:
      // each of them has either left before it is filed, or is kept with it.
      // Every one takes turns with the verdicts and removals in the event, before the first row it
      // locks: a repeat waits for the caller's first report, whose row one of those may be writing.
      await lockEvents(tx, {
        organizers: context.targetIsEvent ? [target.eventId] : [],
        reports: [target.eventId],
      });
      if (isLimited) await lockForTransaction(tx, `report-limit:${target.eventId}:${callerId}`);
      await lockForTransaction(tx, reportTargetLockKey(target));
      if (!(await this.isAsRead(tx, target, snapshot))) return "changed";
      const replaced = mayReplace
        ? await closeReplacedReport(tx, this.callersOpenReportOn(callerId, target), dto.reason)
        : null;
      const [row] = await tx.report.createManyAndReturn({
        data: [
          {
            ...target,
            reporterId: callerId,
            reason: dto.reason,
            note: dto.note ?? null,
            queue: toPlatform ? ReportQueue.PLATFORM : ReportQueue.ORGANIZERS,
            escalatedAt: toPlatform ? new Date() : null,
            escalationReasons: routing,
            // A child-safety report is held from the start, so its evidence
            // outlives any delete until the platform has decided (§7).
            // An intimate image must be removed within 48 hours (§7), also
            // once a child-safety report has taken the place of the first one.
            removalDueAt: replaced?.removalDueAt ?? removalDueAtFor(dto.reason, new Date()),
            // Filed the moment the first one closed, which is how the two are matched (withReplacementOutcome).
            ...(replaced?.resolvedAt && { createdAt: replaced.resolvedAt }),
            ...(dto.reason === ReportReason.CHILD_SAFETY && {
              holdUntil: new Date(Date.now() + CHILD_SAFETY_HOLD_DAYS * 24 * 60 * 60 * 1000),
              holdReason: ReportHoldReason.CHILD_SAFETY,
            }),
          },
        ],
        skipDuplicates: true,
      });
      if (!row) {
        // Never close the first one without the second: this takes it back.
        if (replaced) throw new ApiException("REPORT_CHANGED_CONCURRENTLY");
        return null;
      }
      if (replaced && context.targetIsEvent) await keepFormerOrganizers(tx, replaced.id, row.id);
      if (isLimited) await this.assertWithinDailyLimit(tx, callerId, target.eventId);
      await this.evidenceService.writeSnapshot(tx, row.id, snapshot);

      // What this report did once it was counted: tipped a photo over its hide
      // threshold, or put the event under review. Recorded, but it doesn't move
      // the report: hiding and reviewing already protect the members.
      const consequences = await this.consequenceReasonsFor(tx, row, target.eventId, context);
      if (consequences.length > 0) {
        await tx.report.update({ where: { id: row.id }, data: { escalationReasons: { push: consequences } } });
      }
      const created = { ...row, escalationReasons: [...row.escalationReasons, ...consequences] };
      return { created, consequences, replaced, queued: await this.notifyReportCreated(tx, created) };
    });
    if (saved === "changed") return null;
    if (!saved) return this.findOpenReport(callerId, target);

    const { created, consequences, replaced, queued } = saved;
    if (queued > 0) this.notifications.kick();

    // Ids, reason and target type only: the note is free text and never logged.
    const fields = {
      reportId: created.id,
      eventId: created.eventId,
      callerId,
      targetType: created.targetType,
      photoId: created.photoId,
      reportedUserId: created.reportedUserId,
      reason: created.reason,
      queue: created.queue,
      ...(replaced && { replacedReportId: replaced.id, replacedReason: replaced.reason }),
      // Whose cover it is, so the reviewer of an event report knows where to look.
      ...(context.targetIsEvent && { coverUpdatedById: context.coverUpdatedById ?? null }),
      audit: true,
    };
    this.logger.info({ event: "report.created", ...fields }, "Report created");

    const escalationReasons = [...routing, ...consequences];
    if (escalationReasons.length > 0) {
      // The event the platform owner's alert rule keys off (docs/alerting.md
      // §3). No identities: those stay on report.created above.
      this.logger.warn(
        {
          ...escalationAlertFields(created, escalationReasons.map(escalationLogName)),
          nobodyFree: await isNobodyFree(this.prisma, created.id),
        },
        "Report needs platform attention",
      );
    }

    return created;
  }

  /**
   * Whether the target is still there, with the image the snapshot names: the
   * photo's file, the member's profile picture or the event's cover. Its rows
   * stay locked until the report is saved, so a change of the image, and a
   * member leaving, wait for it. The event comes first and then the photo or
   * the account, as when one of them is deleted.
   *
   * FOR KEY SHARE is enough: each of these keys is unique in its table, so
   * changing one takes the same lock as deleting its row.
   */
  private async isAsRead(
    tx: Prisma.TransactionClient,
    { targetType, eventId, photoId, reportedUserId }: ReportTarget,
    snapshot: EvidenceSnapshot,
  ): Promise<boolean> {
    let image: string | null | undefined;
    if (targetType === ReportTargetType.MEMBER) {
      const userId = reportedUserId!;
      await lockEventAndMember(tx, eventId, userId);
      const members = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM "EventAccess" WHERE "eventId" = ${eventId}::uuid AND "userId" = ${userId}::uuid FOR KEY SHARE`;
      if (members.length === 0) return false;
      await tx.$executeRaw`SELECT 1 FROM "UserDetails" WHERE "userId" = ${userId}::uuid FOR KEY SHARE`;
      image = (await tx.userDetails.findUnique({ where: { userId }, select: { avatarS3Key: true } }))?.avatarS3Key;
    } else {
      await tx.$executeRaw`SELECT 1 FROM "Event" WHERE "id" = ${eventId}::uuid FOR KEY SHARE`;
      if (photoId) {
        await tx.$executeRaw`SELECT 1 FROM "Photo" WHERE "id" = ${photoId}::uuid FOR KEY SHARE`;
        image = (await tx.photo.findUnique({ where: { id: photoId }, select: { s3Key: true } }))?.s3Key;
      } else {
        image = (await tx.event.findUnique({ where: { id: eventId }, select: { coverS3Key: true } }))?.coverS3Key;
      }
    }
    return (image ?? null) === (snapshot.objectS3Key ?? null);
  }

  /**
   * A step that follows a committed verdict and can't be part of it, such as
   * deleting evidence from storage. The verdict stands either way, so a
   * failure is logged, not thrown: a 500 would send the caller to retry, and
   * the retry gets 409 without ever running the step again.
   */
  private async afterCommit(step: () => Promise<unknown>, failure: AfterCommitFailure): Promise<void> {
    try {
      await step();
    } catch (error) {
      const { level, message, ...fields } = failure;
      this.logger[level]({ err: error as Error, ...fields }, message);
    }
  }

  /**
   * Tells the event's organizers about a new report in their queue (EV-33),
   * and about the photo it may have hidden, in the report's transaction.
   * Platform-only reasons stay off the organizer channel. Returns how many
   * pushes are queued, for the caller to kick after the commit.
   */
  private async notifyReportCreated(tx: Prisma.TransactionClient, report: Report): Promise<number> {
    const { id, eventId, createdAt } = report;
    if (!eventId || report.queue !== ReportQueue.ORGANIZERS || PLATFORM_ONLY_REPORT_REASONS.includes(report.reason)) {
      return 0;
    }
    const organizers = await this.organizerIds(tx, eventId, [report.reporterId, report.reportedUserId]);
    return this.notifications.notifyReportToCheck(tx, organizers, { id, eventId, createdAt });
  }

  /**
   * Uploader / removed-member pushes of a REMOVE_* resolution (EV-33), queued
   * in its transaction. Whoever is removed with their photo gets only the one
   * about their membership. Returns how many.
   */
  private async notifyRemovals(
    tx: Prisma.TransactionClient,
    args: {
      eventId: string;
      reportId: string;
      photo: { id: string; addedById: string | null } | null;
      removedMemberId: string | null;
    },
  ): Promise<number> {
    let queued = 0;
    if (args.photo?.addedById && args.photo.addedById !== args.removedMemberId) {
      queued += await this.notifications.notify(tx, NotificationType.PHOTO_REMOVED, [args.photo.addedById], {
        eventId: args.eventId,
        photoId: args.photo.id,
      });
    }
    if (args.removedMemberId) {
      queued += await this.notifications.notify(tx, NotificationType.MEMBER_REMOVED, [args.removedMemberId], {
        eventId: args.eventId,
        reportId: args.reportId,
      });
    }
    return queued;
  }

  private async organizerIds(
    tx: Prisma.TransactionClient,
    eventId: string,
    exclude: Array<string | null | undefined>,
  ): Promise<string[]> {
    const excluded = new Set(exclude.filter((id): id is string => !!id));
    const rows = await tx.eventAccess.findMany({
      where: { eventId, accessLevel: AccessLevel.ORGANIZER },
      select: { userId: true },
    });
    return (rows ?? []).map((row) => row.userId).filter((id) => !excluded.has(id));
  }

  /** The reasons known before the report exists: they decide its queue. */
  private async routingReasonsFor(
    reason: ReportReason,
    eventId: string,
    context: EscalationContext,
  ): Promise<ReportEscalation[]> {
    const reasons: ReportEscalation[] = [];

    if (SEVERE_REPORT_REASONS.includes(reason)) reasons.push(ReportEscalation.SEVERE_REASON);
    if (reason === ReportReason.CHILD_SAFETY) reasons.push(ReportEscalation.CHILD_SAFETY);
    if (reason === ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE) reasons.push(ReportEscalation.INTIMATE_IMAGE);
    if (context.targetIsEvent) reasons.push(ReportEscalation.TARGET_IS_EVENT);
    if (context.reportedAccess?.accessLevel === AccessLevel.ORGANIZER) {
      reasons.push(ReportEscalation.TARGET_IS_ORGANIZER);
      // With no other organizer who can act, nobody in the event could resolve it.
      const others = await this.prisma.eventAccess.count({
        where: { ...WORKING_ORGANIZER, eventId, userId: { not: context.reportedAccess.userId } },
      });
      if (others === 0) reasons.push(ReportEscalation.TARGET_IS_SOLE_ORGANIZER);
    }
    if (context.galleryClosed) reasons.push(ReportEscalation.GALLERY_CLOSED);

    return reasons;
  }

  /** The reasons that follow from counting the new report. */
  private async consequenceReasonsFor(
    tx: Prisma.TransactionClient,
    report: Report,
    eventId: string,
    context: EscalationContext,
  ): Promise<ReportEscalation[]> {
    const reasons: ReportEscalation[] = [];

    if (report.photoId && context.hideThreshold !== undefined) {
      const openReports = await tx.report.count({
        where: { photoId: report.photoId, status: ReportStatus.OPEN },
      });
      // The report that tips the photo over is the one that says so. The
      // threshold moves with the event's member count, so a report can also
      // find it already passed with no OPEN report on the photo saying so;
      // then this one does, and a later report doesn't.
      if (
        openReports === context.hideThreshold ||
        (openReports > context.hideThreshold && !(await this.hideAlreadyRecorded(tx, report)))
      ) {
        reasons.push(ReportEscalation.HIDE_THRESHOLD_REACHED);
      }
    }
    if (context.targetIsEvent && context.memberCount !== undefined) {
      if (await this.putUnderReviewAtThreshold(tx, eventId, context.memberCount)) {
        reasons.push(ReportEscalation.EVENT_UNDER_REVIEW);
      }
    }

    return reasons;
  }

  /** Whether another OPEN report on the photo already recorded that it hid it. */
  private async hideAlreadyRecorded(tx: Prisma.TransactionClient, report: Report): Promise<boolean> {
    const tagged = await tx.report.findFirst({
      where: {
        photoId: report.photoId,
        status: ReportStatus.OPEN,
        id: { not: report.id },
        escalationReasons: { has: ReportEscalation.HIDE_THRESHOLD_REACHED },
      },
      select: { id: true },
    });
    return !!tagged;
  }

  /**
   * Puts the event under review once its OPEN event reports reach
   * `underReviewThreshold`. A member with one on each of two covers counts once.
   * Returns whether this call did it: the update only matches an event not
   * already under review, so of two reports that cross the threshold together
   * exactly one says so. Only the platform lifts it.
   */
  private async putUnderReviewAtThreshold(
    tx: Prisma.TransactionClient,
    eventId: string,
    memberCount: number,
  ): Promise<boolean> {
    const openReports = await tx.report.findMany({
      where: { eventId, targetType: ReportTargetType.EVENT, status: ReportStatus.OPEN },
      select: { id: true, reason: true, reporterId: true },
    });
    const reporters = new Set(openReports.map(({ id, reporterId }) => reporterId ?? id));
    const severity = openReports.some((open) => PLATFORM_ONLY_REPORT_REASONS.includes(open.reason))
      ? "platform_only"
      : openReports.some((open) => SEVERE_REPORT_REASONS.includes(open.reason))
        ? "severe"
        : "none";
    if (reporters.size < underReviewThreshold(memberCount, severity)) return false;

    const { count } = await tx.event.updateMany({
      where: { id: eventId, underReviewAt: null },
      data: { underReviewAt: new Date() },
    });
    return count === 1;
  }

  /** The audit line for a review that ended because the platform dismissed its last event report. */
  private logReviewLiftedByDismissal(
    eventId: string,
    moderatorId: string,
    underReviewAt: Date,
    reportId: string,
  ): void {
    this.logger.info(
      {
        event: "event.review.lifted",
        eventId,
        moderatorId,
        underReviewAt,
        reportId,
        trigger: "dismissal",
        audit: true,
      },
      "Event review lifted: its last open event report was dismissed",
    );
  }
}
