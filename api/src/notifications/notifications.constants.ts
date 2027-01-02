/**
 * The most phones one account keeps registered. Registering another drops the
 * one seen least recently: a person rarely has more, and a cap keeps one
 * account from collecting push tokens without bound.
 */
export const MAX_DEVICES_PER_USER = 10;

/**
 * The shape of an Expo push token. Checked before storing so a typo or a raw
 * APNs/FCM token is a 400 here, not a failed send later.
 */
export const EXPO_PUSH_TOKEN_PATTERN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{1,200}\]$/;

/**
 * Sender passes one notification gets before it is FAILED and reported. With
 * the backoff below, the 8th and last pass comes about 2 hours after the
 * first (1 + 2 + 4 + 8 + 16 + 32 + 60 minutes), so an Expo outage or a
 * credential fixed within that window loses nothing.
 */
export const DEFAULT_NOTIFICATION_MAX_ATTEMPTS = 8;

/**
 * Why a notification was skipped, when that means its occasion may still be
 * announced: the person had no phone registered, it came up too late, as after
 * an outage, or the photos it was about were gone by then and others may come.
 * The sender writes these as `lastError`.
 */
export const NEVER_SENT_REASONS = ["no_devices", "expired", "nothing_to_see"] as const;

/** Days a notification is kept, sent or not, before it and its deliveries are deleted. */
export const DEFAULT_NOTIFICATION_RETENTION_DAYS = 90;

/**
 * Days without a registration after which a phone is dropped. The app
 * registers on every launch, and FCM treats a token unused for 270 days as
 * stale, so this matches it.
 */
export const DEFAULT_NOTIFICATION_DEVICE_STALE_DAYS = 270;

/**
 * Minutes after the first push about an event's reports before the next one
 * to the same organizer. Each further push doubles the wait, up to the
 * maximum: 5, 10, 20, 40, then every 60 minutes. A maximum without a new push
 * starts over (docs/notifications.md §3).
 */
export const DEFAULT_NOTIFICATION_REPORT_FIRST_WAIT_MINUTES = 5;
export const DEFAULT_NOTIFICATION_REPORT_MAX_WAIT_MINUTES = 60;

/**
 * When people hear that others added photos to their event: from this hour on
 * their own clock, for so many hours. Passes after the first reach whoever
 * became due since, and after a short outage everyone.
 */
export const DEFAULT_NEW_PHOTOS_HOUR = 12;
export const NEW_PHOTOS_HOURS = 2;

/**
 * How long a push about a removed photo waits for more of them, and how long
 * after it the next one about the same event goes out at the earliest
 * (removed-photos-push.ts).
 */
export const REMOVED_PHOTOS_COLLECT_MINUTES = 5;
export const REMOVED_PHOTOS_MIN_GAP_MINUTES = 60;

/** Notifications one sender batch claims. Each user has at most MAX_DEVICES_PER_USER phones. */
export const NOTIFICATION_SEND_BATCH_SIZE = 50;

/** Batches one sender run handles before leaving the rest to the next run. */
export const NOTIFICATION_SEND_MAX_BATCHES_PER_RUN = 20;

/**
 * With nothing due, the sender still looks in the outbox on every multiple of
 * this: the same minutes as the gallery and receipt jobs, so a database that
 * sleeps when idle is woken once for all of them (docs/notifications.md §4).
 */
export const NOTIFICATION_IDLE_LOOK_MS = 15 * 60_000;

/** How long a sender pass holds the notifications it claimed. Longer than any normal send. */
export const NOTIFICATION_CLAIM_LEASE_SECONDS = 300;

/**
 * No request to Expo starts with less than this left on the lease: room for
 * the request to time out and for its result to be written, retries included.
 */
export const NOTIFICATION_LEASE_MARGIN_SECONDS = 30;

/** Waits before writing a send's result again when the database fails. */
export const NOTIFICATION_SETTLE_RETRY_DELAYS_MS = [500, 2000, 5000] as const;

/**
 * First retry after this many seconds, doubling per attempt up to the cap. A
 * Retry-After from Expo is honoured up to the same cap.
 */
export const NOTIFICATION_RETRY_BASE_SECONDS = 60;
export const NOTIFICATION_RETRY_MAX_SECONDS = 3600;

/**
 * Expo keeps receipts for about a day and has them ready after a few minutes.
 * Checked between these ages; a ticket never checked in that window stays
 * TICKETED.
 */
export const NOTIFICATION_RECEIPT_MIN_AGE_MINUTES = 15;
export const NOTIFICATION_RECEIPT_MAX_AGE_HOURS = 24;
