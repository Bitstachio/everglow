import type { EventResponseDto, InviteAccessLevel } from "@/lib/api/generated";

/** The two invites an organizer can send (05.1–05.2): one admits people who add photos, one people who only look. */
export type InviteKind = "participant" | "viewer";

export const ENVELOPE_KINDS: InviteKind[] = ["participant", "viewer"];

const ACCESS_LEVELS: Record<InviteKind, InviteAccessLevel> = { participant: "PARTICIPANT", viewer: "VIEWER" };

export const inviteAccessLevel = (kind: InviteKind): InviteAccessLevel => ACCESS_LEVELS[kind];

/**
 * An organizer ended it early, and its photos are still here for a last day.
 * Nobody can add photos or join any more; everyone can look and save.
 */
export const hasEnded = (event: Pick<EventResponseDto, "deactivatedAt" | "galleryState">): boolean =>
  event.deactivatedAt !== null && event.galleryState === "OPEN";

/**
 * It ended with no photo left in it, so there is nothing to keep for a last day. The storage
 * counts every photo, those still uploading too, as the API does before it deletes the event.
 */
export const endedWithoutPhotos = (
  event: Pick<EventResponseDto, "deactivatedAt" | "galleryState" | "usage">,
): boolean => hasEnded(event) && Number(event.usage.storageBytes) === 0;

/**
 * Whether the invite still admits anyone. A closed roll can't be joined
 * (05.6), nor one an organizer ended whose photos are still there; one under
 * review is on hold until Everglow decides (05.7); a suspended one stays shut.
 * The API refuses joins in all four.
 */
export type InviteState = "open" | "ended" | "closed" | "onHold" | "suspended";

export const inviteState = (
  event: Pick<EventResponseDto, "deactivatedAt" | "galleryState" | "status">,
): InviteState => {
  if (event.galleryState === "CLOSED") return "closed";
  if (event.status === "SUSPENDED") return "suspended";
  if (hasEnded(event)) return "ended";
  if (event.status === "UNDER_REVIEW") return "onHold";
  return "open";
};

/**
 * No more people fit. The invites stay as they are and admit someone again once
 * a place frees up; until then the API refuses a join (EVENT_MEMBER_LIMIT_REACHED).
 */
export const isFullOfPeople = (event: Pick<EventResponseDto, "limits" | "usage">): boolean =>
  event.limits.members !== null && event.usage.members >= event.limits.members;

/** When a closed roll's photos went. One an organizer ended can keep them for a last day, so not when it was ended. */
export const closedOn = (event: Pick<EventResponseDto, "galleryClosesAt" | "updatedAt">): string =>
  event.galleryClosesAt ?? event.updatedAt;

/**
 * An organizer ended it before it opened: it closed ahead of the day it was set
 * for, and never had photos. Every other event closes after it opens.
 */
export const neverOpened = (event: Pick<EventResponseDto, "galleryOpensAt" | "galleryClosesAt">): boolean =>
  event.galleryClosesAt !== null && new Date(event.galleryClosesAt) < new Date(event.galleryOpensAt);

/**
 * Whether a closed event says that photos are removed when an event closes. Not one that never
 * opened, or while Everglow looks at it, because then its photos are kept.
 */
export const saysPhotosAreRemoved = (
  event: Pick<EventResponseDto, "galleryOpensAt" | "galleryClosesAt" | "status">,
): boolean => event.status === "ACTIVE" && !neverOpened(event);

/** The link an invite carries. The API lists invites for organizers only, so anyone else gets none. */
export const inviteUrl = (event: Pick<EventResponseDto, "invites">, kind: InviteKind): string | null =>
  event.invites.find((invite) => invite.accessLevel === ACCESS_LEVELS[kind])?.invitationUrl ?? null;

/** How many invites the organizer holds: one per kind the API listed an invite for. A closed roll has none. */
export const inviteCount = (event: Pick<EventResponseDto, "invites">): number =>
  ENVELOPE_KINDS.filter((kind) => inviteUrl(event, kind) !== null).length;
