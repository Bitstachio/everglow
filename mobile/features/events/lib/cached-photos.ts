import { Image } from "expo-image";
import { Directory, File, Paths } from "expo-file-system";
import { z } from "zod";
import { Platform } from "react-native";
import { displayCacheKey, originalCacheKey, thumbnailCacheKey } from "./photo-preview";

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

/**
 * An iPhone also keeps the blurred pictures the reports screens make, each
 * under the photo's key with the blur in it. Android keeps no copies of those.
 */
const REPORT_BLURS = [24, 40];

const keysOf = (photoId: string) =>
  [thumbnailCacheKey(photoId), displayCacheKey(photoId), originalCacheKey(photoId)].flatMap((key) => [
    key,
    ...(Platform.OS === "ios"
      ? REPORT_BLURS.map((radius) => `${key}-SDImageBlurTransformer(${radius.toFixed(6)})`)
      : []),
  ]);

const recordFile = () => new File(new Directory(Paths.cache, "photos"), "cached.json");

let record: CachedPhotos | null = null;
let writeTimer: ReturnType<typeof setTimeout> | undefined;
let cleanUpTimer: ReturnType<typeof setTimeout> | undefined;
/** Photos to delete the pictures of. They stay in the record until that is done. */
let gone = new Set<string>();
/** Goes up when everything is forgotten, so a clean-up under way stops. */
let forgotten = 0;

const load = (): CachedPhotos => {
  if (record) return record;
  try {
    const file = recordFile();
    record = file.exists ? cachedPhotosSchema.parse(JSON.parse(file.textSync())) : {};
  } catch {
    // Unreadable: it fills again from the photos shown next.
    record = {};
  }
  return record;
};

const write = () => {
  writeTimer = undefined;
  try {
    new Directory(Paths.cache, "photos").create({ intermediates: true, idempotent: true });
    recordFile().write(JSON.stringify(load()));
  } catch {
    // A full disk: the next change writes it all again.
  }
};

const changed = () => {
  writeTimer ??= setTimeout(write, RECORD_WRITE_DELAY_MS);
};

/** `done` is false when a picture couldn't be deleted, or the photo came back; `found` is whether there was one. */
const deletePictures = async (photoId: string): Promise<{ done: boolean; found: boolean }> => {
  let done = true;
  let found = false;
  for (const key of keysOf(photoId)) {
    try {
      const path = await Image.getCachePathAsync(key);
      // The photo came back while the phone was looking.
      if (!gone.has(photoId)) return { done: false, found };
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

const cleanUp = async () => {
  const startedAt = forgotten;
  let found = false;
  for (const photoId of [...gone]) {
    if (!gone.has(photoId)) continue;
    const deleted = await deletePictures(photoId);
    if (forgotten !== startedAt) return;
    found ||= deleted.found;
    // One that failed stays in the record, for the next time the app learns the photo is gone. Never again by itself.
    if (gone.delete(photoId) && deleted.done) forget(photoId);
  }
  cleanUpTimer = undefined;
  // More came in meanwhile.
  if (gone.size > 0) scheduleCleanUp();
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

/** The events this phone may have pictures of. */
export const eventsWithCachedPhotos = () => Object.keys(load());

/** These photos are on the event's list, so their pictures may be on this phone, and may stay. */
export const rememberPhotos = (
  eventId: string,
  closesAt: string | null,
  photos: { id: string; createdAt: string }[],
) => {
  if (photos.length === 0) return;
  const event = (load()[eventId] ??= { closesAt, photos: {} });
  for (const { id, createdAt } of photos) {
    gone.delete(id);
    if (event.photos[id] === createdAt) continue;
    event.photos[id] = createdAt;
    changed();
  }
};

/** An event's photos stay until then: ending early or a review can move it. */
export const rememberClosing = (eventId: string, closesAt: string | null) => {
  const event = load()[eventId];
  if (!event || event.closesAt === closesAt) return;
  event.closesAt = closesAt;
  changed();
};

/** Deletes these photos' pictures from the phone, in a moment. */
export const photosGone = (photoIds: string[]) => {
  if (photoIds.length === 0) return;
  photoIds.forEach((id) => gone.add(id));
  scheduleCleanUp();
};

/**
 * The event's photos that aren't on its list any more. The list is newest
 * first and may not be loaded to its end: `loadedBackTo` is when its last photo
 * was added, or null for the whole list. Older photos may still be on it.
 */
export const photosMissingFrom = (eventId: string, listed: Set<string>, loadedBackTo: string | null) =>
  Object.entries(load()[eventId]?.photos ?? {})
    .filter(([id, addedAt]) => !listed.has(id) && (loadedBackTo === null || addedAt > loadedBackTo))
    .map(([id]) => id);

/** Every photo of the event is gone for this person. */
export const eventPhotosGone = (eventId: string) => photosGone(Object.keys(load()[eventId]?.photos ?? {}));

/** Events whose photos went while the app was closed, by this phone's clock: it may be offline. */
export const closedEventsGone = (now = Date.now()) => {
  for (const [eventId, { closesAt }] of Object.entries(load()))
    if (closesAt !== null && Date.parse(closesAt) <= now) eventPhotosGone(eventId);
};

/** The account left this phone, and every picture with it. */
export const forgetCachedPhotos = () => {
  forgotten += 1;
  clearTimeout(writeTimer);
  clearTimeout(cleanUpTimer);
  writeTimer = undefined;
  cleanUpTimer = undefined;
  gone = new Set();
  record = {};
  try {
    const file = recordFile();
    if (file.exists) file.delete();
  } catch {
    write();
  }
};
