import { AccessLevel, Event, EventInvite } from "generated/prisma/client";
import { EventLimits, EventUsage } from "src/plans/event-plan.service";
import { calendarDateOf } from "src/plans/gallery-schedule";
import { GALLERY_STATES, type GalleryState, galleryStateOf, isEventOver } from "src/plans/plans.constants";
import { EventBanListResponseDto } from "../dto/event-ban-list-response.dto";
import { EventBanResponseDto } from "../dto/event-ban-response.dto";
import { EventInviteResponseDto } from "../dto/event-invite-response.dto";
import { EventParticipantResponseDto } from "../dto/event-participant-response.dto";
import { EventResponseDto } from "../dto/event-response.dto";
import { InvitePreviewResponseDto } from "../dto/invite-preview-response.dto";
import { PublicInviteResponseDto } from "../dto/public-invite-response.dto";
import { eventStatusOf, INVITE_PREVIEW_STATES } from "../events.constants";
import { buildInvitationUrl } from "../events.invitation";
import { EventBanWithUser, EventParticipant, InvitePreview, PublicInvite } from "../events.types";

const INVITE_SORT_ORDER: Record<string, number> = {
  PARTICIPANT: 0,
  VIEWER: 1,
};

/** The roles that are sent the participant link: never one that would gain the right to upload by using it. */
const ROLES_SENT_PARTICIPANT_LINK: readonly AccessLevel[] = [AccessLevel.ORGANIZER, AccessLevel.PARTICIPANT];

/** What an invite says: an event that was ended is closed to anyone who isn't in it, even while its photos stay. */
const galleryStateForInvite = (event: Event): GalleryState =>
  isEventOver(event) ? GALLERY_STATES.CLOSED : galleryStateOf(event);

export class EventMapper {
  /**
   * `coverUrl` is presigned by the caller; the mapper never sees S3, and the key is never returned.
   * `limits` and `usage` come from EventPlanService (limitsOf, usageFor);
   * `photoCount` from PhotoVisibilityService.countVisibleTo, for the caller.
   * `accessLevel` is the caller's role on this event.
   */
  static toResponseDto(
    event: Event,
    coverUrl: string | null,
    limits: EventLimits,
    usage: EventUsage,
    photoCount: number,
    accessLevel: AccessLevel,
    invites: EventInvite[] = [],
  ): EventResponseDto {
    // An event that was ended or has closed can't be joined, so like `invites` it has no link to share.
    const hasParticipantLink = !isEventOver(event) && ROLES_SENT_PARTICIPANT_LINK.includes(accessLevel);

    return {
      id: event.id,
      title: event.title,
      // A suspended event's details are hidden; the title stays, so members know which it is.
      description: event.suspendedAt ? null : event.description,
      date: calendarDateOf(event.date),
      timezone: event.timezone,
      creatorId: event.creatorId,
      accessLevel,
      invitationUrl: hasParticipantLink ? buildInvitationUrl(event.invitationUrl) : null,
      invites: EventMapper.toInviteResponseDtoList(invites),
      coverUrl,
      status: eventStatusOf(event),
      plan: limits.plan,
      galleryState: galleryStateOf(event),
      galleryOpensAt: event.galleryOpensAt,
      galleryClosesAt: event.galleryClosesAt,
      galleryWindowDays: event.galleryWindowDays,
      galleryWindowOptions: limits.galleryWindowOptions,
      deactivatedAt: event.deactivatedAt,
      limits: { members: limits.memberLimit, storageBytes: limits.storageLimitBytes?.toString() ?? null },
      usage: { members: usage.members, storageBytes: usage.storageBytes.toString() },
      photoCount,
      createdAt: event.createdAt,
      updatedAt: event.updatedAt,
    };
  }

  /**
   * No cover, description or invites: the caller isn't a member yet. Ids only
   * where there is something to do with them: the event to open, the organizer
   * to unblock. A suspended event isn't named to them either, nor is its host,
   * whatever the state says about the caller (docs/moderation.md §8).
   */
  static toInvitePreviewResponseDto(preview: InvitePreview): InvitePreviewResponseDto {
    const { event, host } = preview;
    const canUnblockHost = preview.state === INVITE_PREVIEW_STATES.ORGANIZER_BLOCKED_BY_CALLER;
    const isMember = preview.state === INVITE_PREVIEW_STATES.ALREADY_A_MEMBER;
    const isNamed = isMember || !event.suspendedAt;
    return {
      state: preview.state,
      eventId: isMember ? event.id : null,
      title: isNamed ? event.title : null,
      date: calendarDateOf(event.date),
      timezone: event.timezone,
      invitationUrl: buildInvitationUrl(preview.token),
      accessLevel: preview.accessLevel,
      galleryState: galleryStateForInvite(event),
      galleryOpensAt: event.galleryOpensAt,
      galleryClosesAt: event.galleryClosesAt,
      memberCount: preview.memberCount,
      memberLimit: preview.memberLimit,
      host: isNamed && host ? { userId: canUnblockHost ? host.userId : null, name: host.name } : null,
    };
  }

  static toPublicInviteResponseDto({ event, hostName }: PublicInvite): PublicInviteResponseDto {
    return {
      title: event.title,
      description: event.description,
      date: calendarDateOf(event.date),
      hostName,
      galleryState: galleryStateForInvite(event),
    };
  }

  static toInviteResponseDto(invite: EventInvite): EventInviteResponseDto {
    return {
      accessLevel: invite.accessLevel,
      invitationUrl: buildInvitationUrl(invite.token),
    };
  }

  static toInviteResponseDtoList(invites: EventInvite[]): EventInviteResponseDto[] {
    return [...invites]
      .sort((a, b) => (INVITE_SORT_ORDER[a.accessLevel] ?? 99) - (INVITE_SORT_ORDER[b.accessLevel] ?? 99))
      .map((invite) => EventMapper.toInviteResponseDto(invite));
  }

  static toParticipantResponseDto(participant: EventParticipant): EventParticipantResponseDto {
    return {
      userId: participant.userId,
      username: participant.username,
      name: participant.name,
      accessLevel: participant.accessLevel,
      avatarUrl: participant.avatarUrl,
      isBlockedByCaller: participant.isBlockedByCaller,
      photoCount: participant.photoCount,
    };
  }

  static toParticipantResponseDtoList(participants: EventParticipant[]): EventParticipantResponseDto[] {
    return participants.map((participant) => EventMapper.toParticipantResponseDto(participant));
  }

  static toBanResponseDto(ban: EventBanWithUser): EventBanResponseDto {
    return {
      userId: ban.userId,
      name: ban.user.details?.name ?? null,
      username: ban.user.details?.username ?? null,
    };
  }

  static toBanListResponseDto(bans: EventBanWithUser[]): EventBanListResponseDto {
    return { items: bans.map((ban) => EventMapper.toBanResponseDto(ban)) };
  }
}
