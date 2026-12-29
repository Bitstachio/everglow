import type { PhotoPreview } from "@/components/ui/retrying-photo";
import type { EventResponseDto, PhotoResponseDto } from "../types";
import { closedOn } from "./invite-status";
import { photoPreview } from "./photo-preview";

/**
 * Home groups every roll by its gallery state (03.3–03.4): the live rolls
 * first — last day soonest — then upcoming, then the closed ones below.
 */
export type GroupedEvents = {
  /** OPEN rolls, the one closing soonest first. */
  live: EventResponseDto[];
  /** UPCOMING rolls, the one opening soonest first. */
  upcoming: EventResponseDto[];
  /** CLOSED rolls, most recently closed first. */
  closed: EventResponseDto[];
};

/** A photo in an event's preview row: its thumbnail, or the original when that's missing. Its cache key names it. */
export type EventPhoto = PhotoPreview & { cacheKey: string };

/** Frames in a roll's strip on Home. */
export const PREVIEW_PHOTOS = 4;

/** A roll's latest photos, newest first, as its strip on Home shows them. */
export const toEventPhotos = (
  photos: Pick<PhotoResponseDto, "id" | "url" | "thumbnailUrl" | "displayUrl" | "createdAt">[],
  now: number = Date.now(),
): EventPhoto[] => photos.slice(0, PREVIEW_PHOTOS).map((photo) => photoPreview(photo, now));

const DAY_MS = 24 * 60 * 60 * 1000;

const time = (iso: string | null): number => (iso ? new Date(iso).getTime() : NaN);

export const groupEvents = (events: EventResponseDto[]): GroupedEvents => {
  const live = events.filter((event) => event.galleryState === "OPEN");
  const upcoming = events.filter((event) => event.galleryState === "UPCOMING");
  const closed = events.filter((event) => event.galleryState === "CLOSED");

  // Soonest to close first; a roll that never closes sits after the dated ones.
  live.sort((a, b) => (time(a.galleryClosesAt) || Infinity) - (time(b.galleryClosesAt) || Infinity));
  upcoming.sort((a, b) => time(a.galleryOpensAt) - time(b.galleryOpensAt));
  closed.sort((a, b) => time(closedOn(b)) - time(closedOn(a)));

  return { live, upcoming, closed };
};

/**
 * The line of edge print on the right of a roll, as a descriptor so the screen
 * owns the words (`home` namespace) and this stays testable.
 */
export type EventTime =
  | { kind: "closingSoon"; hours: number; minutes: number }
  | { kind: "closesOn"; iso: string }
  | { kind: "open" }
  | { kind: "opensOn"; /** An upcoming event opens as its day begins. */ day: string }
  | { kind: "closedOn"; iso: string };

export const eventTime = (event: EventResponseDto, now: Date = new Date()): EventTime => {
  if (event.galleryState === "UPCOMING") return { kind: "opensOn", day: event.date };
  if (event.galleryState === "CLOSED") return { kind: "closedOn", iso: closedOn(event) };

  // OPEN
  if (!event.galleryClosesAt) return { kind: "open" };
  const msLeft = new Date(event.galleryClosesAt).getTime() - now.getTime();
  // Closed since the list loaded; Home fetches it again.
  if (msLeft <= 0) return { kind: "closedOn", iso: event.galleryClosesAt };
  // An event on hold or suspended takes no photos, so there are no hours left to count.
  if (msLeft <= DAY_MS && event.status === "ACTIVE") {
    return {
      kind: "closingSoon",
      hours: Math.floor(msLeft / (60 * 60 * 1000)),
      minutes: Math.floor((msLeft % (60 * 60 * 1000)) / (60 * 1000)),
    };
  }
  return { kind: "closesOn", iso: event.galleryClosesAt };
};

/** How long the API's word that an event is open still counts once its closing time has passed on this phone. */
export const OPEN_ANSWER_MS = 5 * 60 * 1000;

/**
 * What the phone's clock makes of an event, beside the API's last answer:
 *
 * - `closed`: its closing time has passed, and nothing recent says it is still
 *   open. Its photos and invites go until the API answers.
 * - `unsure`: its closing time has passed, but the API has called it open since.
 *   This clock is ahead, so the API's word counts, and it is asked again.
 * - `agrees`: nothing to ask.
 *
 * It is worked out from the answer and its time, never remembered, so every
 * page says the same and a new answer puts it right.
 */
export const clockSays = (
  { galleryState, galleryClosesAt }: Pick<EventResponseDto, "galleryState" | "galleryClosesAt">,
  answeredAt: number,
  now = Date.now(),
): "agrees" | "unsure" | "closed" => {
  const closesAt = galleryClosesAt === null ? Infinity : Date.parse(galleryClosesAt);
  if (galleryState === "CLOSED" || now < closesAt) return "agrees";
  return answeredAt >= closesAt && now - answeredAt < OPEN_ANSWER_MS ? "unsure" : "closed";
};

/** The event as the API will answer once it says it has closed: nothing to look at or share. */
export const asClosed = (event: EventResponseDto): EventResponseDto => ({
  ...event,
  galleryState: "CLOSED",
  invites: [],
  invitationUrl: null,
});

/** On its last day, an open roll's time is circled in pencil (03.3). */
export const isLastDay = (event: EventResponseDto, now: Date = new Date()): boolean =>
  eventTime(event, now).kind === "closingSoon";

/** Whether an event's timing line reads the same at both times. Only its last day is counted in minutes. */
export const readsTheSame = (event: EventResponseDto, before: Date, now: Date): boolean => {
  const { kind } = eventTime(event, now);
  return kind !== "closingSoon" && kind === eventTime(event, before).kind;
};

/**
 * How many frames a roll holds: the roll's `photoCount`, or the frames loaded so far when more
 * have landed since it was read. An API from before `photoCount` leaves it out, so the loaded
 * frames stand in rather than NaN.
 */
export const eventPhotoCount = (loaded: number, photoCount: number | undefined): number =>
  typeof photoCount === "number" && Number.isFinite(photoCount) ? Math.max(loaded, photoCount) : loaded;
