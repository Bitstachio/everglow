import { Image } from "expo-image";
import { File } from "expo-file-system";
import { z } from "zod";
import { Platform } from "react-native";
import { readCachedPhotosFile, removeCachedPhotosFile, writeCachedPhotosFile } from "@/lib/cached-photos-file";
import { blurredCacheKey, displayCacheKey, originalCacheKey, REPORT_BLUR, thumbnailCacheKey } from "./photo-preview";

/**
 * Which photos of which event this phone may still have pictures of, so they
 * can be deleted once the event's photos are gone, also when the app was
 * closed at that moment. It holds ids and times, no links or names, and lives
 * beside the pictures: in the app's private cache folder.
 */
type CachedPhotos = Record<
  string,
  {
    /** When the event's photos go, if they do. */
    closesAt: string | null;
    /** The photos, each with when it was added. */
    photos: Record<string, string>;
  }
>;

const cachedPhotosSchema = z.record(
  z.string(),
  z.object({ closesAt: z.string().nullable(), photos: z.record(z.string(), z.string()) }),
);

/** A roll loads page by page: one write for all of them. */
export const RECORD_WRITE_DELAY_MS = 1000;

/** By then the page has let go of the photos, and the app has opened. */
export const CLEAN_UP_DELAY_MS = 3000;

/** Every key a photo's pictures are cached under. */
const keysOf = (photoId: string) =>
  [thumbnailCacheKey(photoId), displayCacheKey(photoId), originalCacheKey(photoId)].flatMap((key) => [
    key,
    // Android keeps no blurred copies.
    ...(Platform.OS === "ios" ? Object.values(REPORT_BLUR).map((radius) => blurredCacheKey(key, radius)) : []),
  ]);

let record: CachedPhotos | null = null;
let writeTimer: ReturnType<typeof setTimeout> | undefined;
let cleanUpTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Answers overlap, and an older one mustn't undo a newer one. So what the app
 * learns is numbered in the order it came, and so are the starts of its reads.
 */
let steps = 0;
export const nextStep = () => ++steps;

/**
 * Whose pictures to delete, and since which step. A whole event and a single
 * photo are kept apart: an event that turns out to be open keeps its photos,
 * but not one that was deleted from it. They stay in the record until it's done.
 */
const goneEvents = new Map<string, number>();
const gonePhotos = new Map<string, number>();
/** When an answer last had them. */
const seenEvents = new Map<string, number>();
const seenPhotos = new Map<string, number>();

const isGone = (eventId: string | null, photoId: string) =>
  gonePhotos.has(photoId) || (eventId !== null && goneEvents.has(eventId));

/** Goes up when everything is forgotten, so a clean-up under way stops. */
let forgotten = 0;

const load = (): CachedPhotos => {
  if (record) return record;
  try {
    record = cachedPhotosSchema.parse(readCachedPhotosFile() ?? {});
  } catch {
    // Unreadable: it fills again from the photos shown next.
    record = {};
  }
  return record;
};

const write = () => {
  writeTimer = undefined;
  try {
    writeCachedPhotosFile(load());
  } catch {
    // A full disk: the next change writes it all again.
  }
};

const changed = () => {
  writeTimer ??= setTimeout(write, RECORD_WRITE_DELAY_MS);
};

/** `done` is false when a picture couldn't be deleted, or the photo came back; `found` is whether there was one. */
const deletePictures = async (eventId: string | null, photoId: string): Promise<{ done: boolean; found: boolean }> => {
  let done = true;
  let found = false;
  for (const key of keysOf(photoId)) {
    try {
      const path = await Image.getCachePathAsync(key);
      // The photo came back while the phone was looking.
      if (!isGone(eventId, photoId)) return { done: false, found };
      if (!path) continue;
      const file = new File(path.startsWith("file://") ? path : `file://${path}`);
      if (file.exists) file.delete();
      found = true;
    } catch {
      done = false;
    }
  }
  return { done, found };
};

/** Done with these, unless they went again meanwhile. */
const settle = (gone: Map<string, number>, handled: [string, number][]) => {
  for (const [id, since] of handled) if (gone.get(id) === since) gone.delete(id);
};

const cleanUp = async () => {
  const startedAt = forgotten;
  const events = [...goneEvents];
  const photos = [...gonePhotos];
  const pictures: [string | null, string][] = [
    ...events.flatMap(([eventId]) =>
      Object.keys(load()[eventId]?.photos ?? {}).map((photoId): [string, string] => [eventId, photoId]),
    ),
    ...photos.map(([photoId]): [null, string] => [null, photoId]),
  ];
  let found = false;
  for (const [eventId, photoId] of pictures) {
    if (!isGone(eventId, photoId)) continue;
    const deleted = await deletePictures(eventId, photoId);
    if (forgotten !== startedAt) return;
    found ||= deleted.found;
    // One that failed stays in the record, for the next time the app learns the photo is gone. Never again by itself.
    if (deleted.done) forget(photoId);
  }
  settle(goneEvents, events);
  settle(gonePhotos, photos);
  cleanUpTimer = undefined;
  // More came in meanwhile.
  if (goneEvents.size + gonePhotos.size > 0) scheduleCleanUp();
  if (!found) return;
  try {
    // The phone can't drop one picture from memory. The others are read from disk again.
    await Image.clearMemoryCache();
  } catch {
    // Nothing asks for the photos any more, and memory goes with the app.
  }
};

const forget = (photoId: string) => {
  const events = load();
  for (const [eventId, { photos }] of Object.entries(events)) {
    if (!(photoId in photos)) continue;
    delete photos[photoId];
    if (Object.keys(photos).length === 0) delete events[eventId];
    changed();
  }
};

const scheduleCleanUp = () => {
  cleanUpTimer ??= setTimeout(() => void cleanUp(), CLEAN_UP_DELAY_MS);
};

/** The event is there and its photos may stay, says an answer read from step `readFrom` on. */
export const eventOpen = (eventId: string, closesAt: string | null, readFrom: number) => {
  seenEvents.set(eventId, nextStep());
  if ((goneEvents.get(eventId) ?? Infinity) < readFrom) goneEvents.delete(eventId);
  const event = load()[eventId];
  // Ending early or a review can move it.
  if (!event || event.closesAt === closesAt) return;
  event.closesAt = closesAt;
  changed();
};

/** These photos are on the event's list, so their pictures may be on this phone, and may stay. */
export const photosListed = (
  eventId: string,
  closesAt: string | null,
  photos: { id: string; createdAt: string }[],
  readFrom: number,
) => {
  if (photos.length === 0) return;
  const event = (load()[eventId] ??= { closesAt, photos: {} });
  for (const { id, createdAt } of photos) {
    seenPhotos.set(id, nextStep());
    if ((gonePhotos.get(id) ?? Infinity) < readFrom) gonePhotos.delete(id);
    if (event.photos[id] === createdAt) continue;
    event.photos[id] = createdAt;
    changed();
  }
};

/** Deletes these photos' pictures from the phone, in a moment. */
export const photosGone = (photoIds: string[]) => {
  if (photoIds.length === 0) return;
  for (const id of photoIds) gonePhotos.set(id, nextStep());
  scheduleCleanUp();
};

/** The same for all of an event's photos: it closed, or isn't this person's any more. */
export const eventGone = (eventId: string, since = nextStep()) => {
  if (!load()[eventId]) return;
  goneEvents.set(eventId, since);
  scheduleCleanUp();
};

/** A list of events leaves these out. One seen since the reading began may be newer than the list. */
export const eventsMissingFrom = (listed: Set<string>, readFrom: number) =>
  Object.keys(load()).filter((id) => !listed.has(id) && !((seenEvents.get(id) ?? 0) > readFrom));

/**
 * The event's photos that its list, read from step `readFrom` on, leaves out.
 * The list is newest first and may not be loaded to its end: `loadedBackTo` is
 * when its last photo was added, or null for the whole list. Older photos may
 * still be on it, and so may one seen since the reading began.
 */
export const photosMissingFrom = (
  eventId: string,
  listed: Set<string>,
  loadedBackTo: string | null,
  readFrom: number,
) =>
  Object.entries(load()[eventId]?.photos ?? {})
    .filter(
      ([id, addedAt]) =>
        !listed.has(id) && (loadedBackTo === null || addedAt > loadedBackTo) && !((seenPhotos.get(id) ?? 0) > readFrom),
    )
    .map(([id]) => id);

/** Events past their closing time by this phone's clock: it may be offline. Any answer knows better. */
export const closedEventsGone = (now = Date.now()) => {
  for (const [eventId, { closesAt }] of Object.entries(load()))
    if (closesAt !== null && Date.parse(closesAt) <= now && !goneEvents.has(eventId)) eventGone(eventId, 0);
};

/** Nobody is signed in on this phone any more, and every picture goes with them. */
export const forgetCachedPhotos = () => {
  forgotten += 1;
  clearTimeout(writeTimer);
  clearTimeout(cleanUpTimer);
  writeTimer = undefined;
  cleanUpTimer = undefined;
  for (const known of [goneEvents, gonePhotos, seenEvents, seenPhotos]) known.clear();
  record = {};
  removeCachedPhotosFile();
};
