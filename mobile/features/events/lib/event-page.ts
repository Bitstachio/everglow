import { calendarDayIn } from "@/lib/time-zone";
import { formatStorageBytes } from "../utils";
import { isLastDay } from "./events";
import type { EventParticipantResponseDto, EventResponseDto, PhotoResponseDto } from "../types";

/**
 * The event page (chapter 07) is one screen through the roll's whole life.
 * These helpers pick what it shows from the event, the caller's role and the
 * clock, so the screen owns the words and this stays testable.
 */

/** Organizers manage the event; participants add photos; viewers look and save. */
export type MemberRole = "organizer" | "participant" | "viewer";

/**
 * - upcoming: 07.1 / 07.2, before the gallery opens
 * - empty: 07.4, open with no frames yet
 * - open: 07.5–07.8, the contact sheet
 * - closed: 07.9, the photos are gone
 * - underReview / suspended: 07.10 / 07.11, held by Everglow
 */
export type EventStage = "upcoming" | "empty" | "open" | "closed" | "underReview" | "suspended";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** The caller's role, as the event itself gives it: no need to wait for, or ask for, the people list. */
export const memberRole = ({ accessLevel }: Pick<EventResponseDto, "accessLevel">): MemberRole => {
  if (accessLevel === "ORGANIZER") return "organizer";
  return accessLevel === "VIEWER" ? "viewer" : "participant";
};

export type EventStatus = Exclude<EventStage, "empty">;

/** What an event says it is, on Home, in settings and on its page. Moderation comes first. */
export const eventStatus = (event: Pick<EventResponseDto, "status" | "galleryState">): EventStatus => {
  if (event.status === "SUSPENDED") return "suspended";
  if (event.galleryState === "CLOSED") return "closed";
  if (event.status === "UNDER_REVIEW") return "underReview";
  return event.galleryState === "UPCOMING" ? "upcoming" : "open";
};

/** Nobody sees the event's photos, organizers included. An upcoming event isn't gone: its photos are still to come. */
export const photosGone = (event: Pick<EventResponseDto, "status" | "galleryState">): boolean =>
  event.galleryState === "CLOSED" || event.status === "SUSPENDED";

/** The last day of an event's photos if it is ended `now`, as the API sets it: tomorrow there, or its own last day if sooner. */
export const lastDayIfEnded = (
  { galleryClosesAt, timezone }: Pick<EventResponseDto, "galleryClosesAt" | "timezone">,
  now: Date,
): Date => {
  const today = calendarDayIn(now, timezone);
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const ownLastDay = galleryClosesAt ? calendarDayIn(new Date(galleryClosesAt), timezone) : tomorrow;
  return ownLastDay < tomorrow ? ownLastDay : tomorrow;
};

/**
 * Whether ending an event `now` brings its last day forward. Only then does the API tell the
 * others: about its own last day, today or tomorrow, they hear anyway.
 */
export const closesSoonerIfEnded = (
  event: Pick<EventResponseDto, "galleryClosesAt" | "timezone">,
  now: Date,
): boolean =>
  !event.galleryClosesAt || lastDayIfEnded(event, now) < calendarDayIn(new Date(event.galleryClosesAt), event.timezone);

export const eventStage = (
  event: Pick<EventResponseDto, "status" | "galleryState">,
  frameCount: number,
): EventStage => {
  const status = eventStatus(event);
  return status === "open" && frameCount === 0 ? "empty" : status;
};

/** How long until something happens, in the largest unit that reads well. */
export type Duration = { kind: "days"; days: number } | { kind: "hoursMinutes"; hours: number; minutes: number };

export const durationUntil = (iso: string, now: Date): Duration => {
  const ms = Math.max(0, new Date(iso).getTime() - now.getTime());
  if (ms > DAY_MS) return { kind: "days", days: Math.ceil(ms / DAY_MS) };
  return { kind: "hoursMinutes", hours: Math.floor(ms / HOUR_MS), minutes: Math.floor((ms % HOUR_MS) / MINUTE_MS) };
};

/** The middle of the band: when it opens, how long is left, or why it's held. */
export type BandTime =
  | { kind: "opensIn"; duration: Duration }
  | { kind: "left"; duration: Duration }
  | { kind: "open" }
  | { kind: "onHold" }
  | { kind: "suspended" };

export const bandTime = (
  event: Pick<EventResponseDto, "status" | "galleryState" | "galleryOpensAt" | "galleryClosesAt">,
  now: Date,
): BandTime => {
  if (event.status === "SUSPENDED") return { kind: "suspended" };
  if (event.status === "UNDER_REVIEW") return { kind: "onHold" };
  if (event.galleryState === "UPCOMING") return { kind: "opensIn", duration: durationUntil(event.galleryOpensAt, now) };
  if (!event.galleryClosesAt) return { kind: "open" };
  return { kind: "left", duration: durationUntil(event.galleryClosesAt, now) };
};

/** An open roll's last 24 hours, as on Home. The time left is circled; not while it's held. */
export const isEventLastDay = (event: EventResponseDto, now: Date): boolean =>
  event.status === "ACTIVE" && isLastDay(event, now);

/** An upcoming roll whose gallery has opened since it loaded. */
export const hasOpened = (event: Pick<EventResponseDto, "galleryState" | "galleryOpensAt">, now: Date): boolean =>
  event.galleryState === "UPCOMING" && new Date(event.galleryOpensAt) <= now;

/**
 * The left of the band. Same for every role on open and upcoming: storage, so
 * the limit is visible even when nothing has been added yet. Suspended hides it.
 */
export type BandStock = { kind: "storage" } | { kind: "hidden" };

export const bandStock = (stage: EventStage): BandStock => {
  if (stage === "suspended") return { kind: "hidden" };
  return { kind: "storage" };
};

/**
 * "1.2" and "3 GB" for the band's "1.2 / 3 GB". The unit is dropped from the
 * used side only when both share it, so "300 MB" never reads as "300 / 3 GB".
 */
export const storagePair = (usedBytes: number, limitBytes: number): { used: string; limit: string } => {
  // Nothing used reads "0 / 3 GB", not "0 B / 3 GB".
  if (usedBytes <= 0) return { used: "0", limit: formatStorageBytes(limitBytes) };
  const used = formatStorageBytes(usedBytes, { roundDown: true });
  const limit = formatStorageBytes(limitBytes);
  const [usedValue, usedUnit] = used.split(" ");
  return { used: usedUnit === limit.split(" ")[1] ? (usedValue ?? used) : used, limit };
};

/** First token of a display name. e.g. "Maya" from "Maya Chen". */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

/** A frame on the contact sheet: newest first, numbered in the order it was added. */
export type GalleryPhoto = {
  photo: PhotoResponseDto;
  number: number;
  /** The uploader's first name, "You", or null once they've left or deleted their account. */
  by: string | null;
  /**
   * The uploader deleted their account and kept the frame (the API clears the
   * uploader). Shown as "Deleted account", never as who it was. Someone who
   * merely left the roll still has an uploader id and stays unsigned.
   */
  deleted: boolean;
  /** The list of people isn't here, such as offline after a restart: whose photo it is can't be said, not that nobody knows. */
  namePending?: boolean;
  /** Only current participants can supply an uploader portrait. */
  uploader: Pick<
    EventParticipantResponseDto,
    "userId" | "name" | "avatarUrl" | "username" | "accessLevel" | "isBlockedByCaller"
  > | null;
  /** Added by someone else since the caller last looked. */
  isNew: boolean;
};

/** What photo numbers count down from: the photos listed, and how many there are, loaded or not. */
export type PhotoNumbering = { photos: PhotoResponseDto[]; total: number };

/**
 * The total that leaves the photos already on screen with the numbers they
 * have. A reload's photos and the event's new count arrive apart; counting
 * from either alone would number every photo again in between. It goes by the
 * oldest photo in both, since a number changes only when an older photo goes.
 */
export const sameNumbersTotal = (before: PhotoNumbering, photos: PhotoResponseDto[]): number | null => {
  if (before.photos === photos) return before.total;
  const places = new Map(before.photos.map((photo, index) => [photo.id, index]));
  for (let index = photos.length - 1; index >= 0; index -= 1) {
    const place = places.get(photos[index]!.id);
    if (place === undefined) continue;
    const total = before.total - place + index;
    // More have loaded than were ever counted: the count was out of date.
    return total < photos.length ? null : total;
  }
  return null;
};

/**
 * `total` is how many photos there are, loaded or not, so an older page loading
 * changes no number. `participants` is null while there is no list of them.
 */
export const galleryPhotos = (
  photos: PhotoResponseDto[],
  participants: EventParticipantResponseDto[] | null,
  userId: string | undefined,
  lastVisit: string | null,
  you: string,
  total: number = photos.length,
): GalleryPhoto[] => {
  const uploaders = new Map(participants?.map((participant) => [participant.userId, participant]));
  const since = lastVisit ? new Date(lastVisit).getTime() : null;
  return photos.map((photo, index) => {
    const mine = photo.addedById !== null && photo.addedById === userId;
    const uploader = photo.addedById ? uploaders.get(photo.addedById) : undefined;
    return {
      photo,
      number: total - index,
      by: mine ? you : uploader?.name ? firstName(uploader.name) : null,
      uploader: uploader ?? null,
      deleted: photo.addedById === null,
      namePending: participants === null && photo.addedById !== null && !mine,
      isNew: since !== null && !mine && new Date(photo.createdAt).getTime() > since,
    };
  });
};

/** The organizer named on the event: the creator if still on it, else the first organizer. */
export const organizerName = (
  event: Pick<EventResponseDto, "creatorId">,
  participants: EventParticipantResponseDto[],
): string | null => {
  const organizer =
    participants.find((participant) => participant.userId === event.creatorId) ??
    participants.find((participant) => participant.accessLevel === "ORGANIZER");
  return organizer ? firstName(organizer.name) : null;
};

/** A stable seed from an id (FNV-1a): pencil rings, empty-event notes, and the like. */
export const photoSeed = (id: string) => {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

/** One empty-event note for an event; stable for the same id so reopen does not reshuffle. */
export const pickFirstShotNote = (notes: readonly string[], eventId: string): string | undefined => {
  if (notes.length === 0) return undefined;
  return notes[photoSeed(eventId) % notes.length];
};

/** What the sheet over the event's page shows: its menu or a question. */
export type EventSheet =
  | "menu"
  | "leave"
  | "needOrganizer"
  | "room"
  | "freeUpSpace"
  | "fullNotice"
  | "onHoldNotice"
  | "closedSending"
  | "deleteEvent";
