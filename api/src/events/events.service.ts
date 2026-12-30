import { subject } from "@casl/ability";
import { accessibleBy } from "@casl/prisma";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import {
  AccessLevel,
  Event,
  EventInvite,
  Plan,
  Prisma,
  ReportActorRole,
  ReportEscalation,
} from "generated/prisma/client";
import { EventPlanService, galleryNotClosed } from "src/plans/event-plan.service";
import {
  calendarDateOf,
  canonicalizeIanaTimeZone,
  galleryClosesAtOnceEnded,
  gallerySchedule,
  parseCalendarDate,
} from "src/plans/gallery-schedule";
import { countRefusal } from "src/plans/limit-refusals";
import { GALLERY_STATES, galleryStateOf, isEventOver } from "src/plans/plans.constants";
import { PinoLogger } from "nestjs-pino";
import { AbilityFactory } from "src/casl/ability.factory";
import { authorize } from "src/casl/authorize";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { claimRequestKey, recordRequestKeyResource, REQUEST_KEY_SCOPES } from "src/common/request-keys/request-keys";
import { ApiException } from "src/common/errors/api.exception";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { hasControlCharacters } from "src/common/validation/is-readable-text.decorator";
import { ImageUploadService } from "src/images/image-upload.service";
import { hiddenAvatarUserIds } from "src/moderation/avatar-visibility";
import { lockEventReports } from "src/moderation/report-closure";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { GalleryClosingReminderService } from "src/photos/gallery-closing-reminder.service";
import { saveGallerySummary } from "src/photos/gallery-summary";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { isForeignKeyViolation, isRecordNotFound, isUniqueConstraintViolation } from "src/prisma/prisma.errors";
import { PrismaService } from "src/prisma/prisma.service";
import { userWithDetailsInclude } from "src/users/users.types";
import { CreateEventDto } from "./dto/create-event.dto";
import { UpdateEventDto } from "./dto/update-event.dto";
import {
  accessLevelOnJoin,
  lockEventAndMember,
  lockedMemberPhotos,
  lockMembership,
  MEMBER_PHOTOS,
  MemberPhotos,
  recordRoleChange,
  removeMemberInTransaction,
} from "./event-membership";
import { eventCreatedBy, hashEventDetails } from "./event-request-key";
import { assertNotLastOrganizer, WORKING_ORGANIZER } from "./last-organizer";
import {
  EVENT_INVITE_ACCESS_LEVELS,
  EventInviteAccessLevel,
  inviteNotFound,
  isInviteAccessLevel,
} from "./events.invitation";
import { GalleryOpenNotifyService } from "./gallery-open-notify.service";
import { deleteUploadsInTransaction } from "src/photos/photo-deletion";
import { assertNotHeldByPlatform, lockEventState, lockPendingModeration } from "src/moderation/pending-moderation";
import { escalateToPlatform, logEscalations } from "src/moderation/report-escalation";
import { EVENT_ACTIONS, EVENT_SUBJECT } from "./events.abilities";
import {
  EVENT_DATE_MAX_MONTHS_AHEAD,
  INVITE_PREVIEW_STATES,
  latestEventDate,
  type InvitePreviewState,
} from "./events.constants";
import {
  EventAccessWithUser,
  EventBanWithUser,
  EventParticipant,
  eventAccessWithUserInclude,
  eventBanWithUserInclude,
  eventWithCallerAccessInclude,
  LISTED_MEMBER,
  InviteHost,
  InvitePreview,
  PublicInvite,
} from "./events.types";

@Injectable()
export class EventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilityFactory: AbilityFactory,
    private readonly photoPurgeService: PhotoPurgeService,
    private readonly imageUploads: ImageUploadService,
    private readonly eventPlanService: EventPlanService,
    private readonly photoVisibilityService: PhotoVisibilityService,
    private readonly galleryOpenNotify: GalleryOpenNotifyService,
    private readonly closingReminders: GalleryClosingReminderService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async create(creatorId: string, dto: CreateEventDto): Promise<Event> {
    const creator = await this.prisma.user.findUnique({
      where: { id: creatorId },
      include: userWithDetailsInclude,
    });

    if (!creator) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("User", "ID", creatorId));
    if (!creator.details) throw new ApiException("ONBOARDING_INCOMPLETE");

    const ability = this.abilityFactory.createForUser({ id: creatorId, isOnboarded: !!creator.details });
    authorize(ability, EVENT_ACTIONS.CREATE, EVENT_SUBJECT);

    const participantToken = randomUUID();
    const now = new Date();
    const date = this.requireCalendarDate(dto.date);
    const timezone = this.requireTimeZone(dto.timezone);
    this.assertDateInRange(date, now);
    // The gallery stays open for the length the host picked from the plan's
    // options, from the event's date on (docs/event-quotas.md).
    const plan = await this.eventPlanService.newEventPlan(creatorId);
    const galleryWindowDays = this.eventPlanService.resolveGalleryWindow(plan, dto.galleryWindowDays);

    // The active-event check and the insert share a transaction, so two
    // creates by the same person can't both pass it (docs/event-quotas.md).
    const creating = this.prisma.$transaction(async (tx) => {
      const request = dto.requestKey
        ? { userId: creatorId, scope: REQUEST_KEY_SCOPES.EVENT_CREATE, key: dto.requestKey }
        : null;
      // Before the limit, which the event this request already made may have filled.
      if (request) {
        const claim = await claimRequestKey(tx, request, hashEventDetails({ ...dto, date, timezone }));
        if (!claim.claimed) return { event: await eventCreatedBy(tx, creatorId, claim), repeated: true };
      }

      await this.eventPlanService.assertCanCreateEvent(tx, creatorId);
      const created = await tx.event.create({
        data: {
          title: dto.title,
          date: new Date(`${date}T00:00:00.000Z`),
          timezone,
          planId: plan.id,
          galleryWindowDays,
          ...gallerySchedule(date, timezone, galleryWindowDays, now),
          creatorId,
          invitationUrl: participantToken,
          ...(dto.description !== undefined && { description: dto.description }),
          eventAccesses: {
            create: {
              userId: creatorId,
              accessLevel: AccessLevel.ORGANIZER,
            },
          },
          invites: {
            create: [
              { token: participantToken, accessLevel: AccessLevel.PARTICIPANT },
              { token: randomUUID(), accessLevel: AccessLevel.VIEWER },
            ],
          },
        },
      });
      if (request) await recordRequestKeyResource(tx, request, created.id);
      return { event: created, repeated: false };
    });
    const { event, repeated } = await creating.catch((error: unknown) => {
      countRefusal(this.prisma, this.logger, error);
      throw error;
    });

    if (repeated) {
      this.logger.info({ event: "event.create_repeated", eventId: event.id, creatorId }, "Event create repeated");
      return event;
    }

    this.logger.info(
      { event: "event.created", eventId: event.id, creatorId, galleryWindowDays, galleryOpensAt: event.galleryOpensAt },
      "Event created",
    );

    return event;
  }

  async findAllForUser(userId: string): Promise<Event[]> {
    const ability = await this.abilityFactory.createForCaller(userId);
    // Checking against the subject type matches when any read rule exists,
    // which is false only for callers who have not completed onboarding.
    if (!ability.can(EVENT_ACTIONS.READ, EVENT_SUBJECT)) return [];

    return this.prisma.event.findMany({
      where: accessibleBy(ability, EVENT_ACTIONS.READ).ofType(EVENT_SUBJECT) as Prisma.EventWhereInput,
      orderBy: { date: "asc" },
    });
  }

  async joinByInvitationUrl(callerId: string, invitationUrl: string): Promise<Event> {
    const caller = await this.prisma.user.findUnique({
      where: { id: callerId },
      include: userWithDetailsInclude,
    });

    if (!caller) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("User", "ID", callerId));
    if (!caller.details) throw new ApiException("ONBOARDING_INCOMPLETE");
    if (!caller.termsAcceptedAt) throw new ApiException("TERMS_NOT_ACCEPTED");

    const { invite, event } = await this.findInvite(invitationUrl);

    const existing = await this.prisma.eventAccess.findUnique({
      where: { userId_eventId: { userId: callerId, eventId: event.id } },
    });
    if (existing) {
      throw new ApiException("ALREADY_A_MEMBER", { eventId: event.id });
    }

    const [ban, blocks] = await Promise.all([
      this.prisma.eventBan.findUnique({ where: { eventId_userId: { eventId: event.id, userId: callerId } } }),
      this.findBlocksWithOrganizers(event.id, callerId),
    ]);
    // An organizer's block reads as an unknown link, whatever state the event
    // is in. Someone an organizer removed hears what anyone removed does, below.
    if (blocks.byOrganizer && !ban) {
      throw inviteNotFound(invitationUrl);
    }

    // A closed event can't be joined: its photos are gone, and it stays only
    // as a record for the people who were there (docs/event-quotas.md). An
    // upcoming one can.
    this.eventPlanService.assertGalleryNotClosed(event);

    // Removed from the event, by an organizer or the platform: said plainly
    // without naming who, since they already know they were removed.
    if (ban) {
      throw new ApiException("REMOVED_FROM_EVENT");
    }

    // Suspended or under review: members keep access, but no one new comes in
    // until the platform has decided (docs/moderation.md).
    assertNotHeldByPlatform(event);

    // The joiner made this block, so explaining it reveals nothing, and the
    // client can offer to unblock (docs/moderation.md §6).
    if (blocks.blockedOrganizer) {
      throw new ApiException("ORGANIZER_BLOCKED_BY_CALLER", { organizerName: blocks.blockedOrganizer.name });
    }

    // The member check and the insert share a transaction, so two joins to a
    // nearly full event can't both pass it (docs/event-quotas.md).
    const accessLevel = await this.prisma
      .$transaction(async (tx) => {
        // Again under a lock on the event: the platform or an organizer may have acted since the reads above.
        const held = await lockEventState(tx, event.id);
        if (held) {
          assertNotHeldByPlatform(held);
          if (held.galleryOpensAt) this.eventPlanService.assertGalleryNotClosed({ ...event, ...held });
        }
        // Read once a removal of this person that is still being saved is done.
        await lockMembership(tx, event.id, callerId);
        const currentBan = await tx.eventBan.findUnique({
          where: { eventId_userId: { eventId: event.id, userId: callerId } },
        });
        if (currentBan) throw new ApiException("REMOVED_FROM_EVENT");
        await this.eventPlanService.assertCanJoin(tx, event, callerId);
        const granted = await accessLevelOnJoin(tx, {
          eventId: event.id,
          userId: callerId,
          invited: invite.accessLevel,
        });
        await tx.eventAccess
          .create({
            data: {
              userId: callerId,
              eventId: event.id,
              accessLevel: granted,
            },
          })
          .catch((error: unknown) => {
            // The same person joined in another request since the read above.
            if (isUniqueConstraintViolation(error)) throw new ApiException("ALREADY_A_MEMBER", { eventId: event.id });
            throw error;
          });
        return granted;
      })
      .catch(async (error: unknown) => {
        // Deleted by an organizer since the read above: the link now leads nowhere.
        if (isForeignKeyViolation(error) && !(await this.eventExists(event.id))) throw inviteNotFound(invitationUrl);
        countRefusal(this.prisma, this.logger, error, event.id);
        throw error;
      });

    this.logger.info(
      { event: "event.joined", eventId: event.id, callerId, accessLevel },
      "User joined event via invitation URL",
    );

    return event;
  }

  /**
   * Blocks between the caller and the event's organizers, in both directions,
   * in one query: whether an organizer blocked the caller, and the organizer
   * the caller blocked, if any. An organizer's block reads as the same 404 as
   * an unknown link, so a block is never revealed to the person blocked; the
   * caller's own block is explained, since they made it and can undo it.
   * Blocks between the caller and ordinary members do not stop a join
   * (docs/moderation.md §6).
   */
  private async findBlocksWithOrganizers(
    eventId: string,
    callerId: string,
  ): Promise<{ byOrganizer: boolean; blockedOrganizer: InviteHost | null }> {
    const organizerOfThisEvent = { eventAccesses: { some: { eventId, accessLevel: AccessLevel.ORGANIZER } } };
    const blocks = await this.prisma.userBlock.findMany({
      where: {
        OR: [
          { blockedId: callerId, blocker: organizerOfThisEvent },
          { blockerId: callerId, blocked: organizerOfThisEvent },
        ],
      },
      select: { blockerId: true, blockedId: true, blocked: { select: { details: { select: { name: true } } } } },
    });

    const ownBlock = blocks.find((block) => block.blockerId === callerId);
    return {
      byOrganizer: blocks.some((block) => block.blockerId !== callerId),
      blockedOrganizer: ownBlock ? { userId: ownBlock.blockedId, name: ownBlock.blocked.details?.name ?? null } : null,
    };
  }

  /**
   * The invite behind a token, and its event. An unknown token, a leftover
   * organizer link and a deleted event all read as the same 404.
   */
  private async findInvite(
    token: string,
  ): Promise<{ invite: EventInvite & { accessLevel: EventInviteAccessLevel }; event: Event }> {
    // No invite holds a control character, and Postgres refuses to look one up.
    if (hasControlCharacters(token)) throw inviteNotFound(token);

    const invite = await this.prisma.eventInvite.findUnique({ where: { token } });
    // Organizer links no longer exist; one that slipped through reads as unknown.
    if (!invite || !isInviteAccessLevel(invite.accessLevel)) {
      throw inviteNotFound(token);
    }

    const event = await this.prisma.event.findUnique({ where: { id: invite.eventId } });
    if (!event) throw inviteNotFound(token);

    return { invite: { ...invite, accessLevel: invite.accessLevel }, event };
  }

  /**
   * Who an invite names as the host: the creator while they organize the
   * event, or else the longest-standing organizer.
   *
   * Only an organizer who can run the event is named. One whose account is
   * suspended can't reach it, and one whose account is being deleted is
   * leaving: an abandoned deletion must not keep a name on the invite
   * indefinitely (docs/account-deletion.md §4).
   */
  private async findInviteHost(event: Event): Promise<InviteHost | null> {
    const organizers = await this.prisma.eventAccess.findMany({
      where: { ...WORKING_ORGANIZER, eventId: event.id },
      orderBy: { createdAt: "asc" },
      select: { userId: true, user: { select: { details: { select: { name: true } } } } },
    });
    const host = organizers.find((organizer) => organizer.userId === event.creatorId) ?? organizers.at(0);
    return host ? { userId: host.userId, name: host.user.details?.name ?? null } : null;
  }

  /**
   * What an invite leads to, for someone who isn't signed in (the invite web
   * page). With no caller there is nobody to check bans or blocks against. An
   * event that is suspended or under review is the unknown-link 404: its title
   * and description may be what was reported, and this is readable by anyone.
   */
  async findPublicInvite(token: string): Promise<PublicInvite> {
    const { event } = await this.findInvite(token);
    if (event.suspendedAt || event.underReviewAt) throw inviteNotFound(token);

    const host = await this.findInviteHost(event);
    return { event, hostName: host?.name ?? null };
  }

  /**
   * What an invite leads to, and whether the caller could join with it now
   * (EV-77). The state is the first refusal `joinByInvitationUrl` would give,
   * checked in the same order, or JOINABLE; an organizer's block is the same
   * 404. One difference: onboarding is not required, so an invite can open
   * before the last onboarding step. The member count is read without the
   * join lock; join still enforces the limit.
   */
  async previewInvite(callerId: string, token: string): Promise<InvitePreview> {
    const { invite, event } = await this.findInvite(token);

    const [membership, ban, blocks, organizer, memberCount, limits, accessLevel] = await Promise.all([
      this.prisma.eventAccess.findUnique({ where: { userId_eventId: { userId: callerId, eventId: event.id } } }),
      this.prisma.eventBan.findUnique({ where: { eventId_userId: { eventId: event.id, userId: callerId } } }),
      this.findBlocksWithOrganizers(event.id, callerId),
      this.findInviteHost(event),
      this.prisma.eventAccess.count({ where: { eventId: event.id } }),
      this.eventPlanService.limitsOf(event),
      accessLevelOnJoin(this.prisma, { eventId: event.id, userId: callerId, invited: invite.accessLevel }),
    ]);

    if (blocks.byOrganizer && !membership && !ban) {
      throw inviteNotFound(token);
    }

    const host = blocks.blockedOrganizer ?? organizer;

    const state = ((): InvitePreviewState => {
      if (membership) return INVITE_PREVIEW_STATES.ALREADY_A_MEMBER;
      if (isEventOver(event)) return INVITE_PREVIEW_STATES.EVENT_GALLERY_CLOSED;
      if (ban) return INVITE_PREVIEW_STATES.REMOVED_FROM_EVENT;
      if (event.suspendedAt) return INVITE_PREVIEW_STATES.EVENT_SUSPENDED;
      if (event.underReviewAt) return INVITE_PREVIEW_STATES.EVENT_UNDER_REVIEW;
      if (blocks.blockedOrganizer) return INVITE_PREVIEW_STATES.ORGANIZER_BLOCKED_BY_CALLER;
      if (limits.memberLimit !== null && memberCount >= limits.memberLimit) {
        return INVITE_PREVIEW_STATES.EVENT_MEMBER_LIMIT_REACHED;
      }
      return INVITE_PREVIEW_STATES.JOINABLE;
    })();

    return {
      state,
      event,
      token: invite.token,
      accessLevel,
      memberCount,
      memberLimit: limits.memberLimit,
      host,
    };
  }

  async findOne(eventId: string, callerId: string): Promise<Event> {
    const loaded = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: eventWithCallerAccessInclude(callerId),
    });

    if (!loaded) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));

    const ability = await this.abilityFactory.createForCaller(callerId);
    authorize(ability, EVENT_ACTIONS.READ, subject(EVENT_SUBJECT, loaded));

    const { eventAccesses, ...event } = loaded;
    void eventAccesses;
    return event;
  }

  /**
   * The event, once the caller is known to be allowed to update it (its
   * organizers). Everything that manages an event goes through here, so a
   * missing event is 404 and a caller without the ability is 403 everywhere.
   * A suspended event is read-only: 403 EVENT_SUSPENDED, unless the caller
   * only reads (docs/moderation.md §8).
   */
  async getUpdatable(eventId: string, callerId: string, { readOnly = false } = {}): Promise<Event> {
    const loaded = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: eventWithCallerAccessInclude(callerId),
    });

    if (!loaded) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));

    const ability = await this.abilityFactory.createForCaller(callerId);
    authorize(ability, EVENT_ACTIONS.UPDATE, subject(EVENT_SUBJECT, loaded), {
      isMember: loaded.eventAccesses.length > 0,
      refusal: "ORGANIZER_ONLY",
    });
    if (loaded.suspendedAt && !readOnly) throw new ApiException("EVENT_SUSPENDED");

    const { eventAccesses, ...event } = loaded;
    void eventAccesses;
    return event;
  }

  async update(eventId: string, callerId: string, dto: UpdateEventDto): Promise<Event> {
    const event = await this.getUpdatable(eventId, callerId);
    const asksSchedule = dto.date !== undefined || dto.timezone !== undefined || dto.galleryWindowDays !== undefined;
    // The event's own plan version, not the newest one. An event keeps it, so it is read before the lock.
    const plan = asksSchedule ? await this.eventPlanService.planFor(event.planId) : null;

    const { updated, opened } = await this.prisma
      .$transaction(async (tx) => {
        // The three make one schedule, so it is worked out from the event as it
        // is under its lock: what another organizer changed since the read
        // above stays, and an event that was ended meanwhile is not reopened.
        const current = plan ? await this.lockForReschedule(tx, eventId) : event;
        const now = new Date();
        const schedule = plan && this.rescheduleFor(current, dto, plan, now);
        const saved = await tx.event.update({
          where: { id: eventId },
          data: {
            ...(dto.title !== undefined && { title: dto.title }),
            ...(dto.description !== undefined && { description: dto.description }),
            ...schedule,
          },
        });
        const opensGallery = schedule !== null && saved.galleryOpensAt <= now;
        if (opensGallery) await this.galleryOpenNotify.leaveOut(tx, eventId, callerId);
        return { updated: saved, opened: opensGallery };
      })
      .catch((error: unknown) => this.rethrowEventGone(error, eventId));

    this.logger.info({ event: "event.updated", eventId, callerId, fields: Object.keys(dto) }, "Event updated");
    if (opened) this.galleryOpenNotify.kick(eventId);

    return updated;
  }

  /** The event as it is with its row locked until the transaction ends. The same lock an update takes. */
  private async lockForReschedule(tx: Prisma.TransactionClient, eventId: string): Promise<Event> {
    await tx.$executeRaw`SELECT 1 FROM "Event" WHERE "id" = ${eventId}::uuid FOR NO KEY UPDATE`;
    return tx.event.findUniqueOrThrow({ where: { id: eventId } });
  }

  /**
   * The new date, timezone and gallery schedule an update asks for, or null
   * when it changes none of them: sending the current values is not a change.
   * They can change only while the event is upcoming. Once its gallery opens
   * they are locked: a later date would lengthen a gallery people already use,
   * and nobody in it can reopen a closed one (docs/event-quotas.md). The title,
   * description and cover can always change.
   */
  private rescheduleFor(event: Event, dto: UpdateEventDto, plan: Plan, now: Date): Prisma.EventUpdateInput | null {
    const date = dto.date === undefined ? calendarDateOf(event.date) : this.requireCalendarDate(dto.date);
    const askedTimezone = dto.timezone === undefined ? event.timezone : this.requireTimeZone(dto.timezone);
    // Stored before names were canonical, or under its other name: the same zone is not a change.
    const sameZone = askedTimezone === (canonicalizeIanaTimeZone(event.timezone) ?? event.timezone);
    const timezone = sameZone ? event.timezone : askedTimezone;
    const galleryWindowDays = dto.galleryWindowDays === undefined ? event.galleryWindowDays : dto.galleryWindowDays;
    if (
      date === calendarDateOf(event.date) &&
      timezone === event.timezone &&
      galleryWindowDays === event.galleryWindowDays
    ) {
      return null;
    }

    if (galleryStateOf(event, now) !== GALLERY_STATES.UPCOMING) {
      throw new ApiException("EVENT_SCHEDULE_LOCKED");
    }
    this.assertDateInRange(date, now);
    if (dto.galleryWindowDays !== undefined) this.eventPlanService.resolveGalleryWindow(plan, dto.galleryWindowDays);

    return {
      date: new Date(`${date}T00:00:00.000Z`),
      timezone,
      galleryWindowDays,
      ...gallerySchedule(date, timezone, galleryWindowDays, now),
    };
  }

  private requireCalendarDate(value: string): string {
    const date = parseCalendarDate(value);
    if (date) return date;
    throw new BadRequestException(RESPONSE_TEMPLATES.INVALID_VALUE("date", value, "YYYY-MM-DD"));
  }

  private requireTimeZone(value: string): string {
    const timezone = canonicalizeIanaTimeZone(value.trim());
    if (timezone) return timezone;
    throw new BadRequestException(RESPONSE_TEMPLATES.INVALID_VALUE("timezone", value, "a valid IANA time zone"));
  }

  /** Any past calendar day is allowed; a future one at most EVENT_DATE_MAX_MONTHS_AHEAD months away. */
  private assertDateInRange(date: string, now: Date): void {
    if (date <= latestEventDate(now)) return;
    throw new BadRequestException(
      RESPONSE_TEMPLATES.INVALID_VALUE("date", date, `at most ${EVENT_DATE_MAX_MONTHS_AHEAD} months ahead`),
    );
  }

  /**
   * Ends the event now, for an organizer who is done early or needs the place
   * for a new event (docs/event-quotas.md). From this moment no uploads, joins
   * or invite links, and it no longer counts as active. Its photos stay until
   * the end of the next day, so people can save them, and the others in it are
   * told. With nothing to save the gallery closes at once: a photoCount
   * of 0, not open yet, or suspended. It can't be undone.
   *
   * Deactivating an event that was ended or has closed changes nothing, so a
   * retried request succeeds, never gives the photos longer, and a gallery
   * that closed on schedule is never recorded as deactivated.
   */
  async deactivate(eventId: string, callerId: string): Promise<Event> {
    // Allowed for a suspended event: closing it changes nothing anyone sees,
    // and frees the host's place (docs/moderation.md §8).
    const event = await this.getUpdatable(eventId, callerId, { readOnly: true });

    const now = new Date();
    const savesPhotos =
      !event.suspendedAt &&
      galleryStateOf(event, now) === GALLERY_STATES.OPEN &&
      (await this.photosSeenByOrganizer(event, callerId)) > 0;
    const galleryClosesAt = savesPhotos ? galleryClosesAtOnceEnded(event, now) : now;
    // Conditional, so of two organizers deactivating at once one is recorded.
    const { count } = await this.prisma.event.updateMany({
      where: { id: eventId, deactivatedAt: null, ...galleryNotClosed(now) },
      data: { galleryClosesAt, deactivatedAt: now, deactivatedById: callerId },
    });
    if (count > 0) {
      this.logger.info({ event: "event.deactivated", eventId, callerId, audit: true }, "Event deactivated");
      if (savesPhotos) this.closingReminders.kick(eventId);
    }

    return this.prisma.event
      .findUniqueOrThrow({ where: { id: eventId } })
      .catch((error: unknown) => this.rethrowEventGone(error, eventId));
  }

  /** The event's `photoCount` as its organizer gets it, so ending an event does what the app said it would. */
  private async photosSeenByOrganizer(event: Event, organizerId: string): Promise<number> {
    const counts = await this.photoVisibilityService.countVisibleTo(organizerId, [
      // How many people are in it only matters for what a member sees.
      { ...event, eventAccesses: [{ accessLevel: AccessLevel.ORGANIZER }], _count: { eventAccesses: 0 } },
    ]);
    return counts.get(event.id) ?? 0;
  }

  async regenerateInvitationUrl(eventId: string, callerId: string): Promise<Event> {
    return this.regenerateInvite(eventId, callerId, AccessLevel.PARTICIPANT);
  }

  /**
   * Rotates the invite token for one access level. Other roles' links stay
   * valid. The PARTICIPANT token also updates Event.invitationUrl so older
   * clients that only know that field keep working.
   */
  async regenerateInvite(eventId: string, callerId: string, accessLevel: EventInviteAccessLevel): Promise<Event> {
    const event = await this.getUpdatable(eventId, callerId);
    // No new links into a closed event, which can't be joined.
    this.eventPlanService.assertGalleryNotClosed(event);

    const invite = await this.prisma.eventInvite.findUnique({
      where: { eventId_accessLevel: { eventId, accessLevel } },
    });
    if (!invite) {
      throw new NotFoundException(
        RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event invite", "access level", `${eventId}:${accessLevel}`),
      );
    }

    const token = randomUUID();

    const updated = await this.prisma
      .$transaction(async (tx) => {
        await tx.eventInvite.update({
          where: { id: invite.id },
          data: { token },
        });

        if (accessLevel === AccessLevel.PARTICIPANT) {
          return tx.event.update({
            where: { id: eventId },
            data: { invitationUrl: token },
          });
        }

        return tx.event.findUniqueOrThrow({ where: { id: eventId } });
      })
      // An invite goes only with its event, so a missing one is a missing event.
      .catch((error: unknown) => this.rethrowEventGone(error, eventId));

    this.logger.info(
      { event: "event.invite.regenerated", eventId, callerId, accessLevel, audit: true },
      "Event invitation regenerated",
    );

    return updated;
  }

  /** The caller's role on each event. An event they are not, or no longer, a member of is missing. */
  async accessLevelsForCaller(eventIds: string[], callerId: string): Promise<Map<string, AccessLevel>> {
    if (eventIds.length === 0) return new Map();
    const rows = await this.prisma.eventAccess.findMany({
      where: { userId: callerId, eventId: { in: eventIds } },
      select: { eventId: true, accessLevel: true },
    });
    return new Map(rows.map((row) => [row.eventId, row.accessLevel]));
  }

  /**
   * The invite rows of these events in one query, for organizers only:
   * everyone else gets none, so invite tokens are not leaked on event
   * responses. A closed event has none to share, since it can't be joined.
   */
  async invitesForOrganizer(
    events: Event[],
    accessLevels: Map<string, AccessLevel>,
  ): Promise<Map<string, EventInvite[]>> {
    const eventIds = events
      .filter((event) => accessLevels.get(event.id) === AccessLevel.ORGANIZER)
      .filter((event) => !isEventOver(event))
      .map((event) => event.id);
    const invites = new Map<string, EventInvite[]>();
    if (eventIds.length === 0) return invites;

    const rows = await this.prisma.eventInvite.findMany({
      where: { eventId: { in: eventIds }, accessLevel: { in: EVENT_INVITE_ACCESS_LEVELS } },
    });
    for (const row of rows) invites.set(row.eventId, [...(invites.get(row.eventId) ?? []), row]);
    return invites;
  }

  /**
   * Leaving records no ban, so the member can rejoin through the link while
   * the gallery is open, as a viewer if an organizer made them one. With
   * DELETE their photos in the event go too; with KEEP they stay in the
   * gallery until it closes. On a closed event `photos` is ignored: its
   * gallery is gone, and what the close job kept (photos with open reports) is
   * evidence a member must not be able to delete. That is read with the event
   * locked, so a close either came first and counts, or waits for this. A
   * review or suspension changes nothing here: the photos are the member's own.
   */
  async leaveEvent(eventId: string, callerId: string, photos: MemberPhotos = MEMBER_PHOTOS.KEEP): Promise<void> {
    const loaded = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: eventWithCallerAccessInclude(callerId),
    });

    if (!loaded) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));

    if (!loaded.eventAccesses[0]) throw new ApiException("NOT_A_MEMBER", { eventId });

    const deleted = await this.prisma.$transaction(async (tx) => {
      // Whatever their role was above: the last organizer's account deletion may have made them one since.
      await assertNotLastOrganizer(tx, eventId, callerId);
      let deletesPhotos = false;
      if (photos === MEMBER_PHOTOS.DELETE) {
        await lockEventReports(tx, eventId);
        const event = await lockEventState(tx, eventId);
        deletesPhotos = event !== null && galleryStateOf(event) !== GALLERY_STATES.CLOSED;
      }
      await tx.eventAccess
        .delete({ where: { userId_eventId: { userId: callerId, eventId } } })
        .catch((error: unknown) => {
          // Removed by an organizer, or left in another request, since the read above.
          if (isRecordNotFound(error)) throw new ApiException("NOT_A_MEMBER", { eventId });
          throw error;
        });
      return deletesPhotos
        ? deleteUploadsInTransaction(tx, {
            eventId,
            userId: callerId,
            closedBy: { id: callerId, role: ReportActorRole.SUBJECT },
          })
        : null;
    });

    this.logger.info(
      {
        event: "event.left",
        eventId,
        callerId,
        photos,
        photosDeleted: deleted?.photosDeleted ?? 0,
        bytesFreed: (deleted?.bytesFreed ?? 0n).toString(),
        audit: true,
      },
      "User left event",
    );
    logEscalations(this.logger, deleted?.reportsEscalated ?? [], ReportEscalation.TARGET_DELETED, { callerId });

    if (deleted) {
      await this.photoPurgeService.purgeObjects(deleted.photoKeys, {
        event: ALERT_EVENTS.EVENT_MEMBER_PHOTOS_PURGED,
        eventId,
        callerId,
      });
    }
  }

  async getEventParticipants(eventId: string, callerId: string): Promise<EventParticipant[]> {
    const loaded = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: eventWithCallerAccessInclude(callerId),
    });

    if (!loaded) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));

    const ability = await this.abilityFactory.createForCaller(callerId);
    authorize(ability, EVENT_ACTIONS.READ, subject(EVENT_SUBJECT, loaded));

    const [accesses, photoCounts] = await Promise.all([
      this.prisma.eventAccess.findMany({
        where: { eventId, ...LISTED_MEMBER },
        include: eventAccessWithUserInclude(callerId),
        orderBy: { createdAt: "asc" },
      }),
      this.photoVisibilityService.countVisibleByUploader(callerId, eventId),
    ]);

    // Members who have not onboarded have no profile to show. The avatar key
    // arrives with the details row, and one query says which are hidden;
    // presigning each URL is local signing work, not a network call.
    const listed = accesses.filter((access) => access.user.details);
    const hiddenAvatars = await hiddenAvatarUserIds(
      this.prisma,
      callerId,
      listed.map((access) => access.user),
    );
    return Promise.all(
      listed.map((access) =>
        this.toEventParticipant(eventId, access, photoCounts.get(access.userId) ?? 0, hiddenAvatars),
      ),
    );
  }

  async updateUserAccessLevel(
    eventId: string,
    callerId: string,
    targetUserId: string,
    accessLevel: AccessLevel,
  ): Promise<EventParticipant> {
    await this.getUpdatable(eventId, callerId);

    if (callerId === targetUserId) throw new ApiException("CANNOT_CHANGE_OWN_ROLE");

    const targetAccess = await this.prisma.eventAccess.findUnique({
      where: { userId_eventId: { userId: targetUserId, eventId }, ...LISTED_MEMBER },
      include: eventAccessWithUserInclude(callerId),
    });
    if (!targetAccess) throw new ApiException("TARGET_NOT_A_MEMBER", { userId: targetUserId, eventId });

    const photoCount =
      (await this.photoVisibilityService.countVisibleByUploader(callerId, eventId)).get(targetUserId) ?? 0;
    if (targetAccess.accessLevel === accessLevel) {
      const hiddenAvatars = await hiddenAvatarUserIds(this.prisma, callerId, [targetAccess.user]);
      return this.toEventParticipant(eventId, targetAccess, photoCount, hiddenAvatars);
    }

    // An organizer can't judge reports about themselves, so promoting a member
    // hands their OPEN reports to the platform (docs/moderation.md §3).
    // Check last-organizer under the lock unconditionally when setting a
    // non-organizer role: the target may have been promoted since the read above.
    const { updated, escalated } = await this.prisma.$transaction(async (tx) => {
      if (accessLevel !== AccessLevel.ORGANIZER) await assertNotLastOrganizer(tx, eventId, targetUserId);
      await lockEventAndMember(tx, eventId, targetUserId);
      const access = await tx.eventAccess
        .update({
          where: { userId_eventId: { userId: targetUserId, eventId }, ...LISTED_MEMBER },
          data: { accessLevel },
          include: eventAccessWithUserInclude(callerId),
        })
        .catch((error: unknown) => {
          // The target left, was removed or started deleting their account since the read above.
          if (isRecordNotFound(error)) throw new ApiException("TARGET_NOT_A_MEMBER", { userId: targetUserId, eventId });
          throw error;
        });
      await recordRoleChange(tx, { eventId, userId: targetUserId, accessLevel });
      if (accessLevel !== AccessLevel.ORGANIZER) return { updated: access, escalated: [] };

      const reports = await tx.report.findMany({
        where: { eventId, reportedUserId: targetUserId, status: "OPEN", queue: "ORGANIZERS" },
        select: { id: true },
      });
      const moved = await escalateToPlatform(
        tx,
        reports.map((report) => report.id),
        ReportEscalation.TARGET_IS_ORGANIZER,
      );
      return { updated: access, escalated: moved };
    });

    this.logger.info(
      {
        event: "event.access_level.updated",
        eventId,
        callerId,
        targetUserId,
        accessLevel,
        audit: true,
      },
      "Event member access level updated",
    );
    logEscalations(this.logger, escalated, ReportEscalation.TARGET_IS_ORGANIZER, { callerId });

    // Only now, and from what the update returned: they may have been suspended or reported since the read above.
    const hiddenAvatars = await hiddenAvatarUserIds(this.prisma, callerId, [updated.user]);
    return this.toEventParticipant(eventId, updated, photoCount, hiddenAvatars);
  }

  /**
   * Removing a member bans them from rejoining through the invitation link
   * until an organizer lifts it. With DELETE their photos in the event go too,
   * unless its gallery has closed (lockedMemberPhotos); rows in the
   * transaction, objects after it.
   */
  async removeUserFromEvent(
    eventId: string,
    callerId: string,
    targetUserId: string,
    photos: MemberPhotos = MEMBER_PHOTOS.KEEP,
  ): Promise<void> {
    await this.getUpdatable(eventId, callerId);

    if (callerId === targetUserId) throw new ApiException("CANNOT_REMOVE_SELF");

    const targetAccess = await this.prisma.eventAccess.findUnique({
      where: { userId_eventId: { userId: targetUserId, eventId } },
    });
    if (!targetAccess) throw new ApiException("TARGET_NOT_A_MEMBER", { userId: targetUserId, eventId });

    const removed = await this.prisma
      .$transaction(async (tx) => {
        await assertNotLastOrganizer(tx, eventId, targetUserId);
        await lockEventReports(tx, eventId);
        return removeMemberInTransaction(tx, {
          eventId,
          userId: targetUserId,
          removedById: callerId,
          removedByRole: ReportActorRole.ORGANIZER,
          photos: await lockedMemberPhotos(tx, eventId, photos),
        });
      })
      .catch(async (error: unknown) => {
        // The ban points at a row that is gone since the reads above: the event, or else the target's account.
        if (!isForeignKeyViolation(error)) throw error;
        if (await this.eventExists(eventId))
          throw new ApiException("TARGET_NOT_A_MEMBER", { userId: targetUserId, eventId });
        throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));
      });

    this.logger.info(
      {
        event: "event.member.removed",
        eventId,
        callerId,
        targetUserId,
        photos,
        photosDeleted: removed.photosDeleted,
        reportsClosed: removed.reportsClosed,
        filedReportsClosed: removed.filedReportsClosed,
        banned: true,
        audit: true,
      },
      "Event member removed",
    );
    logEscalations(this.logger, removed.reportsEscalated, ReportEscalation.TARGET_DELETED, { callerId });
    logEscalations(this.logger, removed.filedReportsEscalated, ReportEscalation.SEVERE_DISMISSED, { callerId });

    await this.photoPurgeService.purgeObjects(removed.photoKeys, {
      event: ALERT_EVENTS.EVENT_MEMBER_PHOTOS_PURGED,
      eventId,
      callerId,
      targetUserId,
    });
  }

  /** Organizers only, newest first. */
  async listBans(eventId: string, callerId: string): Promise<EventBanWithUser[]> {
    await this.getUpdatable(eventId, callerId, { readOnly: true });

    return this.prisma.eventBan.findMany({
      where: { eventId },
      include: eventBanWithUserInclude,
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Organizers only. Idempotent: lifting a ban that does not exist is the
   * outcome asked for. The person is not re-added; they can rejoin through
   * the link.
   */
  async liftBan(eventId: string, callerId: string, userId: string): Promise<void> {
    await this.getUpdatable(eventId, callerId);

    const { count } = await this.prisma.eventBan.deleteMany({ where: { eventId, userId } });
    if (count > 0) {
      this.logger.info({ event: "event.ban.lifted", eventId, callerId, userId, audit: true }, "Event ban lifted");
    }
  }

  async delete(eventId: string, callerId: string): Promise<void> {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: eventWithCallerAccessInclude(callerId),
    });

    if (!event) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));

    const ability = await this.abilityFactory.createForCaller(callerId);
    authorize(ability, EVENT_ACTIONS.DELETE, subject(EVENT_SUBJECT, event), {
      isMember: event.eventAccesses.length > 0,
      refusal: "ORGANIZER_ONLY",
    });

    // A suspended event is the platform's to restore or delete. Said before
    // "still active", so no one closes a gallery for a delete that is refused
    // anyway (docs/moderation.md §8).
    if (event.suspendedAt) throw new ApiException("EVENT_SUSPENDED");

    // Only an event that is over can be deleted, the way WhatsApp has you exit
    // a group before deleting it: deactivating comes first, so a delete never
    // takes a gallery people are still using (docs/event-quotas.md).
    if (!isEventOver(event)) throw new ApiException("EVENT_STILL_ACTIVE");

    // Collect the photo keys in the same transaction as the delete: the cascade
    // removes every Photo row of the event, so afterwards nothing remembers
    // which objects belonged to it. Rows go first on purpose. Once they are
    // gone no member can see a photo whose object is missing and the
    // uploaders' quota is already released; the objects are then purged
    // best effort after the commit, never inside a database transaction.
    //
    // The cover key comes from the row the delete itself returns, not from the
    // read above, so a cover confirmed in between is still purged.
    //
    // Moderation comes first: an event under review, or with any OPEN report,
    // stays until it has been decided, so deactivating then deleting can't
    // erase what was reported (docs/moderation.md §7).
    const { photoKeys, coverKey } = await this.prisma.$transaction(async (tx) => {
      const pending = await lockPendingModeration(tx, eventId);
      // Read again under that row lock, which a suspension or another delete
      // also needs: what it says now still holds when the delete runs.
      const locked = await tx.event.findUnique({
        where: { id: eventId },
        select: {
          suspendedAt: true,
          deactivatedAt: true,
          galleryOpensAt: true,
          galleryClosesAt: true,
          galleryClosedAt: true,
        },
      });
      if (!locked) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));
      if (locked.suspendedAt) throw new ApiException("EVENT_SUSPENDED");
      if (!isEventOver(locked)) throw new ApiException("EVENT_STILL_ACTIVE");

      // The photos of an event that was ended stay until its gallery closes, so
      // any row at all, whatever its state, keeps the event until then. A new
      // one needs the row locked above, so none can arrive after this read.
      const photos = await tx.photo.findMany({ where: { eventId }, select: { s3Key: true } });
      if (photos.length > 0 && galleryStateOf(locked) !== GALLERY_STATES.CLOSED) {
        throw new ApiException("EVENT_STILL_ACTIVE");
      }
      if (pending) throw new ApiException(pending);

      // Deactivated and deleted within the hour, it was never seen by the close job.
      await saveGallerySummary(tx, eventId);
      const deleted = await tx.event.delete({ where: { id: eventId } });
      return { photoKeys: photos.map((photo) => photo.s3Key), coverKey: deleted.coverS3Key };
    });

    this.logger.info(
      { event: "event.deleted", eventId, callerId, photoCount: photoKeys.length, audit: true },
      "Event deleted",
    );

    await this.photoPurgeService.purgeObjects(coverKey ? [...photoKeys, coverKey] : photoKeys, {
      event: ALERT_EVENTS.EVENT_PHOTOS_PURGED,
      eventId,
      callerId,
    });
  }

  private async eventExists(eventId: string): Promise<boolean> {
    return (await this.prisma.event.count({ where: { id: eventId } })) > 0;
  }

  /** A write that found its event deleted since it was read answers the same 404 as the read would now. */
  private rethrowEventGone(error: unknown, eventId: string): never {
    if (isRecordNotFound(error)) {
      throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));
    }
    throw error;
  }

  private async toEventParticipant(
    eventId: string,
    access: EventAccessWithUser,
    photoCount: number,
    hiddenAvatars: Set<string>,
  ): Promise<EventParticipant> {
    // A member without a profile has no participant to show, as in the roster.
    if (!access.user.details) throw new ApiException("TARGET_NOT_A_MEMBER", { userId: access.userId, eventId });

    return {
      userId: access.userId,
      username: access.user.details.username,
      name: access.user.details.name,
      accessLevel: access.accessLevel,
      avatarUrl: hiddenAvatars.has(access.userId)
        ? null
        : await this.imageUploads.getDownloadUrl(access.user.details.avatarS3Key),
      isBlockedByCaller: access.user.blocksReceived.length > 0,
      photoCount,
    };
  }
}
