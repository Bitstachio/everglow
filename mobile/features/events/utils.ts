import { formatDate } from "@/lib/format-date";
import type { AccessLevel, Event } from "./types";

export const getAccessLevelLabel = (accessLevel: AccessLevel) => {
  switch (accessLevel) {
    case "ORGANIZER":
      return "Organizer";
    case "PARTICIPANT":
      return "Participant";
    case "VIEWER":
      return "Viewer";
    default:
      return accessLevel;
  }
};

/** Prefer `invites`; fall back to the legacy single URL as Participant. */
export const resolveEventInvites = (
  event: Pick<Event, "invitationUrl" | "invites">,
): { accessLevel: AccessLevel; invitationUrl: string }[] => {
  if (event.invites?.length) return event.invites;
  if (!event.invitationUrl) return [];
  return [{ accessLevel: "PARTICIPANT", invitationUrl: event.invitationUrl }];
};

export const inviteUrlForRole = (
  event: Pick<Event, "invitationUrl" | "invites">,
  accessLevel: AccessLevel,
): string | null => {
  const match = resolveEventInvites(event).find((invite) => invite.accessLevel === accessLevel);
  return match?.invitationUrl ?? event.invitationUrl;
};

export const parseFilterDay = (value: string | null): Date => {
  if (!value) return new Date();
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
};

export const formatFilterDay = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export const displayFilterDay = (value: string | null, now: Date = new Date()) =>
  value ? formatDate(parseFilterDay(value), now) : "Select date";

export type EventsListSortDirection = "asc" | "desc";

export const sortEvents = (events: Event[], direction: EventsListSortDirection): Event[] =>
  [...events].sort((a, b) => {
    const delta = a.date.localeCompare(b.date);
    return direction === "asc" ? delta : -delta;
  });

const STORAGE_UNITS = ["B", "KB", "MB", "GB", "TB"];

/**
 * Binary units, so a plan's 3 GiB reads "3 GB". One decimal below 10, as in
 * "1.2 GB"; whole numbers above, as in "300 MB". `roundDown` is for space
 * used: 2.99 GB of 3 GB reads "2.9 GB", never "3 GB" while there's room left.
 */
export const formatStorageBytes = (bytes: number, { roundDown = false } = {}): string => {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < STORAGE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const round = roundDown ? Math.floor : Math.round;
  const rounded = unit === 0 || value >= 10 ? round(value) : round(value * 10) / 10;
  return `${rounded} ${STORAGE_UNITS[unit]}`;
};

/** "1.2 GB of 3 GB used", or "1.2 GB used" on a plan without a storage limit. Never a photo count. */
export const formatEventStorage = (event: Pick<Event, "limits" | "usage">): string => {
  const used = formatStorageBytes(Number(event.usage.storageBytes), { roundDown: true });
  if (event.limits.storageBytes === null) return `${used} used`;
  return `${used} of ${formatStorageBytes(Number(event.limits.storageBytes))} used`;
};

/** Bytes the gallery can still take, uploads in progress counted as used; null without a limit. */
export const eventStorageLeftBytes = (event: Pick<Event, "limits" | "usage">): number | null => {
  if (event.limits.storageBytes === null) return null;
  return Math.max(0, Number(event.limits.storageBytes) - Number(event.usage.storageBytes));
};
