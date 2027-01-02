import { AccessLevel, NotificationType } from "generated/prisma/client";
import { PHOTO_UPLOAD_ACCESS_LEVELS } from "src/photos/photos.constants";
import { afterEventName } from "./event-name";
import { NewPhotosCount } from "./new-photos-push";
import { ReportPushRound } from "./report-push-rounds";

/** What a phone shows, and where tapping it goes. */
export interface RenderedNotification {
  title: string;
  body: string;
  /** An expo-router path in the app, e.g. /events/<id>. Never an outside URL. */
  url: string;
}

/**
 * The languages copy is written in. A phone's BCP 47 tag (UserDevice.locale)
 * picks one by its language; anything else gets English. Translating later
 * means adding the language here and its copy to each entry, nothing more.
 */
export const NOTIFICATION_LOCALES = ["en"] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];
export const DEFAULT_NOTIFICATION_LOCALE: NotificationLocale = "en";

export const resolveNotificationLocale = (tag: string | null | undefined): NotificationLocale => {
  const language = tag?.split(/[-_]/)[0]?.toLowerCase() ?? "";
  return (NOTIFICATION_LOCALES as readonly string[]).includes(language)
    ? (language as NotificationLocale)
    : DEFAULT_NOTIFICATION_LOCALE;
};

/**
 * Android notification channels, one per kind of notification, each with its
 * own switch in the phone's settings and in the app's notification settings.
 * Android fixes a channel's importance once the phone creates it, so kinds
 * that need a different importance or toggle need their own channel. The app
 * creates the same ids (mobile/features/notifications/lib/push.ts); a new id
 * goes in both lists (docs/notifications.md §3).
 */
export const NOTIFICATION_CHANNELS = ["account", "reports", "event_opens", "event_closing", "new_photos"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/**
 * The ids each type is built from, and nothing a person typed: the event's
 * name is read as the push is sent, and never stored (docs/notifications.md §1).
 */
export type NotificationDataByType = {
  TEST: { nonce: string };
  /**
   * `targetKey` names the report the push was queued for (`report:<id>`).
   * Later ones join it: the sender counts what is waiting (report-push-rounds.ts).
   */
  REPORT_TO_CHECK: { eventId: string; targetKey: string } & ReportPushRound;
  /** No longer queued: REPORT_TO_CHECK says how many photos are hidden. Kept for rows queued before that. */
  PHOTO_HIDDEN: { eventId: string; photoId: string; firstReportId?: string } & ReportPushRound;
  /**
   * `photoId` is the first photo it is about, `photos` how many of theirs were
   * removed from the event so far; missing on rows queued before it was added.
   */
  PHOTO_REMOVED: { eventId: string; photoId: string; photos?: number };
  /** `reportId` keeps a later removal (after a rejoin) a separate occasion. */
  MEMBER_REMOVED: { eventId: string; reportId: string };
  /** `until` is when the gallery closes; missing when it never does, and on rows queued before it was added. */
  GALLERY_OPENED: { eventId: string; until?: string };
  /**
   * `window` is which reminder: on the gallery's last day, the day before it,
   * or seven days before it. `until` is when that stops being true, the end of
   * the day it was queued on; missing on rows queued before it was added.
   */
  GALLERY_CLOSING: { eventId: string; window: GalleryClosingWindow; until?: string };
  /** Queued with the event alone: the sender counts the photos as it sends it (new-photos-push.ts). */
  NEW_PHOTOS: { eventId: string } & Partial<NewPhotosCount>;
};

export const GALLERY_CLOSING_WINDOWS = ["today", "1d", "7d"] as const;
export type GalleryClosingWindow = (typeof GALLERY_CLOSING_WINDOWS)[number];

/** What the sender reads about a notification's event right before it sends it. */
export interface EventAsSent {
  /**
   * What the recipient may do in it, null when they are not in it: neither the
   * copy nor the link may offer them something they can't do.
   */
  access: AccessLevel | null;
  /** Whether an organizer ended it before its time. */
  endedEarly: boolean;
  /**
   * Its name as a push may show it (event-name.ts). Null for someone who isn't
   * in it, and while it is under review or suspended. Not for the copy of
   * reports and removals.
   */
  name: string | null;
}

export interface NotificationDefinition<TData> {
  /**
   * Safety and account notices people cannot turn off in settings (EV-142):
   * the preference check is skipped for them.
   */
  required: boolean;
  /**
   * Whether it is pointless once its event is suspended or its gallery has
   * closed: the sender then skips it, however long it was already waiting. No
   * for a notice about what happened to the person themselves.
   */
  needsLiveEvent: boolean;
  /**
   * Whether it goes out only from 09:00 until 21:00 where the recipient is.
   * The sender holds one that comes up at night until their morning, so
   * neither an outage nor a retry wakes anyone. A severe report still goes
   * out at once (report-push-rounds.ts).
   */
  daytimeOnly: boolean;
  /** The Android channel it is posted to (Expo's channelId). */
  channel: NotificationChannel;
  /**
   * How long after it was queued it may still arrive. The sender skips it
   * after that, and passes on what is left as Expo's `ttl`, for a phone that
   * is off. Set it for notices that are pointless late ("closes tomorrow");
   * unset, the sender never skips it and the platforms' default applies (up to
   * about 4 weeks).
   */
  ttlSeconds?: number;
  /**
   * The moment its copy stops being true, when that depends on the event
   * ("closes tomorrow" ends with the day). Cuts `ttlSeconds` short.
   */
  validUntil?: (data: TData) => Date | undefined;
  /**
   * Whether stored data still has this type's shape. Rows are written by
   * older code too, so the sender checks before rendering and FAILs a row
   * that no longer matches, rather than sending broken copy.
   */
  isData: (data: unknown) => data is TData;
  /**
   * One notification per key, ever (until retention deletes it). Name the
   * occasion, not the moment: gallery_closing:1d:<eventId>:<userId>.
   */
  dedupeKey: (userId: string, data: TData) => string;
  /**
   * Pushes with the same key replace each other on the phone. Unset, a push
   * only replaces a second copy of itself. Apple takes at most 64 bytes.
   */
  replaceKey?: (data: TData) => string;
  /** The copy in `locale`, built from ids, counts and what is true of its event as it is sent. */
  render: (data: TData, locale: NotificationLocale, event: EventAsSent) => RenderedNotification;
}

type Catalogue = { [T in NotificationType]: NotificationDefinition<NotificationDataByType[T]> };

/** A plain JSON object whose `keys` are all strings. */
const hasStringFields = <K extends string>(data: unknown, ...keys: K[]): data is Record<K, string> =>
  typeof data === "object" &&
  data !== null &&
  !Array.isArray(data) &&
  keys.every((key) => typeof (data as Record<string, unknown>)[key] === "string");

/** `until` is optional, but when there it must be a moment. */
const hasValidUntil = (data: object): boolean => {
  const { until } = data as { until?: unknown };
  return until === undefined || (typeof until === "string" && !Number.isNaN(Date.parse(until)));
};

const validUntil = ({ until }: { until?: string }): Date | undefined =>
  until === undefined ? undefined : new Date(until);

const TEST_COPY: Record<NotificationLocale, RenderedNotification> = {
  en: {
    title: "Everglow",
    body: "Test notification. If you can read this, notifications reach this phone.",
    url: "/",
  },
};

const REPORT_TO_CHECK_COPY: Record<
  NotificationLocale,
  (waiting: number, hiddenPhotos: number) => Omit<RenderedNotification, "url">
> = {
  en: (waiting, hiddenPhotos) => ({
    title: waiting === 1 ? "A report to check" : `${waiting} reports to check`,
    body:
      hiddenPhotos === 0
        ? "Open the event's reports to decide."
        : hiddenPhotos === 1
          ? "A photo is hidden until you review it."
          : `${hiddenPhotos} photos are hidden until you review them.`,
  }),
};

const PHOTO_HIDDEN_COPY: Record<NotificationLocale, Omit<RenderedNotification, "url">> = {
  en: { title: "A photo is hidden", body: "It stays hidden until you review it." },
};

const PHOTO_REMOVED_COPY: Record<NotificationLocale, (photos: number) => Omit<RenderedNotification, "url">> = {
  en: (photos) =>
    photos === 1
      ? { title: "One of your photos was removed", body: "It's no longer in the event." }
      : { title: `${photos} of your photos were removed`, body: "They're no longer in the event." },
};

/** Names nobody: an organizer or an Everglow moderator can have done it. Only organizers lift a ban, whoever made it. */
const MEMBER_REMOVED_COPY: Record<NotificationLocale, Omit<RenderedNotification, "url">> = {
  en: {
    title: "You were removed from an event",
    body: "Only an organizer can let you back in.",
  },
};

/**
 * The copy of the pushes that say which event they are about. `name` is null
 * when it may not be shown, so each sentence has to work without it.
 */
const GALLERY_OPENED_COPY: Record<
  NotificationLocale,
  (name: string | null, canAddPhotos: boolean) => Omit<RenderedNotification, "url">
> = {
  en: (name, canAddPhotos) => ({
    title: "An event is open",
    body: afterEventName(name, canAddPhotos ? "Add photos as you take them." : "See the photos as people add them."),
  }),
};

const GALLERY_CLOSING_COPY: Record<
  NotificationLocale,
  (name: string | null, window: GalleryClosingWindow) => Omit<RenderedNotification, "url">
> = {
  en: (name, window) => ({
    title: `An event closes ${{ today: "today", "1d": "tomorrow", "7d": "in 7 days" }[window]}`,
    body: afterEventName(name, "Save the photos you want."),
  }),
};

/** For an event an organizer ended. No "by tonight": it closes at 23:59 where the event is, 17:59 in Honolulu. */
const ENDED_EARLY_COPY: Record<NotificationLocale, (name: string | null) => Omit<RenderedNotification, "url">> = {
  en: (name) => ({ title: "An event ended early", body: afterEventName(name, "Save the photos you want now.") }),
};

/** Asks for photos only from people who can add them and haven't yet. */
const NEW_PHOTOS_COPY: Record<
  NotificationLocale,
  (name: string | null, count: NewPhotosCount, canAddPhotos: boolean) => Omit<RenderedNotification, "url">
> = {
  en: (name, { photos, addedOwn }, canAddPhotos) => ({
    title: photos === 1 ? "An event has 1 photo" : `An event has ${photos} photos`,
    body: afterEventName(name, !canAddPhotos ? "Have a look." : addedOwn ? "See what others added." : "Add yours."),
  }),
};

const canAdd = (access: AccessLevel | null): boolean => access !== null && PHOTO_UPLOAD_ACCESS_LEVELS.includes(access);

const isGalleryClosingWindow = (value: unknown): value is GalleryClosingWindow =>
  (GALLERY_CLOSING_WINDOWS as readonly unknown[]).includes(value);

/** The event's page for someone in the event, and the app's start for someone who left or was removed. */
const eventUrlFor = (eventId: string, access: AccessLevel | null): string =>
  access === null ? "/" : `/events/${eventId}`;

/** The latest count of an event's reports is the one that matters. */
const reportsReplaceKey = ({ eventId }: { eventId: string }): string => `reports:${eventId}`;

/**
 * Every notification type, in one place, like the API's error codes. Adding a
 * type: add it to the NotificationType enum (with a migration), to
 * NotificationDataByType, and here; the compiler checks that all three agree.
 * Copy follows docs/voice.md.
 */
export const NOTIFICATION_CATALOGUE: Catalogue = {
  TEST: {
    required: false,
    needsLiveEvent: false,
    daytimeOnly: false,
    channel: "account",
    isData: (data): data is NotificationDataByType["TEST"] => hasStringFields(data, "nonce"),
    dedupeKey: (userId, { nonce }) => `test:${nonce}:${userId}`,
    render: (_data, locale) => TEST_COPY[locale],
  },
  REPORT_TO_CHECK: {
    required: false,
    // Organizers can decide nothing in a suspended event, and a closed gallery's reports are the platform's.
    needsLiveEvent: true,
    daytimeOnly: true,
    channel: "reports",
    ttlSeconds: 7 * 24 * 60 * 60,
    isData: (data): data is NotificationDataByType["REPORT_TO_CHECK"] => hasStringFields(data, "eventId", "targetKey"),
    dedupeKey: (userId, { eventId, targetKey }) => `report_to_check:${eventId}:${targetKey}:${userId}`,
    replaceKey: reportsReplaceKey,
    render: ({ eventId, waiting = 1, hiddenPhotos = 0 }, locale) => ({
      ...REPORT_TO_CHECK_COPY[locale](waiting, hiddenPhotos),
      url: `/events/${eventId}/reports`,
    }),
  },
  PHOTO_HIDDEN: {
    required: false,
    needsLiveEvent: true,
    daytimeOnly: true,
    channel: "reports",
    ttlSeconds: 7 * 24 * 60 * 60,
    isData: (data): data is NotificationDataByType["PHOTO_HIDDEN"] => hasStringFields(data, "eventId", "photoId"),
    dedupeKey: (userId, { photoId, firstReportId }) => `photo_hidden:${photoId}:${firstReportId ?? ""}:${userId}`,
    replaceKey: reportsReplaceKey,
    render: ({ eventId }, locale) => ({
      ...PHOTO_HIDDEN_COPY[locale],
      url: `/events/${eventId}/reports`,
    }),
  },
  PHOTO_REMOVED: {
    required: true,
    needsLiveEvent: false,
    daytimeOnly: true,
    channel: "account",
    isData: (data): data is NotificationDataByType["PHOTO_REMOVED"] => hasStringFields(data, "eventId", "photoId"),
    dedupeKey: (userId, { photoId }) => `photo_removed:${photoId}:${userId}`,
    replaceKey: ({ eventId }) => `photos_removed:${eventId}`,
    render: ({ eventId, photos = 1 }, locale, { access }) => ({
      ...PHOTO_REMOVED_COPY[locale](photos),
      url: eventUrlFor(eventId, access),
    }),
  },
  MEMBER_REMOVED: {
    required: true,
    needsLiveEvent: false,
    daytimeOnly: true,
    channel: "account",
    isData: (data): data is NotificationDataByType["MEMBER_REMOVED"] => hasStringFields(data, "eventId", "reportId"),
    dedupeKey: (userId, { eventId, reportId }) => `member_removed:${eventId}:${reportId}:${userId}`,
    render: ({ eventId }, locale, { access }) => ({
      ...MEMBER_REMOVED_COPY[locale],
      url: eventUrlFor(eventId, access),
    }),
  },
  GALLERY_OPENED: {
    required: false,
    needsLiveEvent: true,
    daytimeOnly: true,
    channel: "event_opens",
    // Stale once the opening moment has passed; keep trying for a day, and through the night after it.
    ttlSeconds: 36 * 60 * 60,
    validUntil,
    isData: (data): data is NotificationDataByType["GALLERY_OPENED"] =>
      hasStringFields(data, "eventId") && hasValidUntil(data),
    dedupeKey: (userId, { eventId }) => `gallery_opened:${eventId}:${userId}`,
    render: ({ eventId }, locale, { access, name }) => ({
      ...GALLERY_OPENED_COPY[locale](name, canAdd(access)),
      url: `/events/${eventId}`,
    }),
  },
  GALLERY_CLOSING: {
    required: false,
    needsLiveEvent: true,
    daytimeOnly: true,
    channel: "event_closing",
    // "Tomorrow" is wrong from midnight on, so `until` cuts this short.
    ttlSeconds: 24 * 60 * 60,
    validUntil,
    isData: (data): data is NotificationDataByType["GALLERY_CLOSING"] =>
      hasStringFields(data, "eventId", "window") && isGalleryClosingWindow(data.window) && hasValidUntil(data),
    dedupeKey: (userId, { eventId, window }) => `gallery_closing:${window}:${eventId}:${userId}`,
    render: ({ eventId, window }, locale, { endedEarly, name }) => ({
      ...(endedEarly ? ENDED_EARLY_COPY[locale](name) : GALLERY_CLOSING_COPY[locale](name, window)),
      url: `/events/${eventId}`,
    }),
  },
  NEW_PHOTOS: {
    required: false,
    needsLiveEvent: true,
    daytimeOnly: true,
    channel: "new_photos",
    // Queued at noon: it may still arrive that day, and not the next.
    ttlSeconds: 9 * 60 * 60,
    isData: (data): data is NotificationDataByType["NEW_PHOTOS"] => hasStringFields(data, "eventId"),
    // The 1 is for the first of an event, so that a second one stays possible.
    dedupeKey: (userId, { eventId }) => `new_photos:1:${eventId}:${userId}`,
    replaceKey: ({ eventId }) => `new_photos:${eventId}`,
    render: ({ eventId, photos = 1, addedOwn = false }, locale, { access, name }) => ({
      ...NEW_PHOTOS_COPY[locale](name, { photos, addedOwn }, canAdd(access)),
      url: `/events/${eventId}`,
    }),
  },
};

/** The entry for a type, with its data as stored: check it with `isData` before rendering. */
export const notificationDefinitionOf = (type: NotificationType): NotificationDefinition<unknown> =>
  NOTIFICATION_CATALOGUE[type] as unknown as NotificationDefinition<unknown>;
