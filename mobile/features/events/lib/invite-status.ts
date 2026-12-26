import type { EventResponseDto, InviteAccessLevel } from "@/lib/api/generated";

/** The two invites an organizer can send (05.1–05.2): one admits people who add photos, one people who only look. */
export type InviteKind = "participant" | "viewer";

export const ENVELOPE_KINDS: InviteKind[] = ["participant", "viewer"];

const ACCESS_LEVELS: Record<InviteKind, InviteAccessLevel> = { participant: "PARTICIPANT", viewer: "VIEWER" };

export const inviteAccessLevel = (kind: InviteKind): InviteAccessLevel => ACCESS_LEVELS[kind];

/**
 * Whether the invite still admits anyone. A closed roll can't be joined
 * (05.6); one under review is on hold until Everglow decides (05.7); a
 * suspended one stays shut. The API refuses joins in all three.
 */
export type InviteState = "open" | "closed" | "onHold" | "suspended";

export const inviteState = (event: Pick<EventResponseDto, "galleryState" | "status">): InviteState => {
  if (event.galleryState === "CLOSED") return "closed";
  if (event.status === "SUSPENDED") return "suspended";
  if (event.status === "UNDER_REVIEW") return "onHold";
  return "open";
};

/**
 * No more people fit. The invites stay as they are and admit someone again once
 * a place frees up; until then the API refuses a join (EVENT_MEMBER_LIMIT_REACHED).
 */
export const isFullOfPeople = (event: Pick<EventResponseDto, "limits" | "usage">): boolean =>
  event.limits.members !== null && event.usage.members >= event.limits.members;

/** When a closed roll's photos went: cut short by an organizer, or at the end of its window. */
export const closedOn = (event: Pick<EventResponseDto, "deactivatedAt" | "galleryClosesAt" | "updatedAt">): string =>
  event.deactivatedAt ?? event.galleryClosesAt ?? event.updatedAt;

/**
 * An organizer ended it before it opened: it closed ahead of the day it was set
 * for, and never had photos. Every other event closes after it opens.
 */
export const neverOpened = (event: Pick<EventResponseDto, "galleryOpensAt" | "galleryClosesAt">): boolean =>
  event.galleryClosesAt !== null && new Date(event.galleryClosesAt) < new Date(event.galleryOpensAt);

/**
 * A closed event's photos are gone for everyone from the moment it closes. Not said of an event
 * that never had any, or while Everglow looks at one, because then its photos are kept.
 */
export const photosWereRemoved = (
  event: Pick<EventResponseDto, "galleryOpensAt" | "galleryClosesAt" | "status">,
): boolean => event.status === "ACTIVE" && !neverOpened(event);

/** The link an invite carries. The API lists invites for organizers only, so anyone else gets none. */
export const inviteUrl = (event: Pick<EventResponseDto, "invites">, kind: InviteKind): string | null =>
  event.invites.find((invite) => invite.accessLevel === ACCESS_LEVELS[kind])?.invitationUrl ?? null;

/** How many invites the organizer holds: one per kind the API listed an invite for. A closed roll has none. */
export const inviteCount = (event: Pick<EventResponseDto, "invites">): number =>
  ENVELOPE_KINDS.filter((kind) => inviteUrl(event, kind) !== null).length;
