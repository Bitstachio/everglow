import { onlineManager } from "@tanstack/react-query";
import { File } from "expo-file-system";
import { z } from "zod";
import { savedPhotoListsDirectory } from "@/lib/cached-photos-file";
import { savedLink } from "@/lib/saved-link";
import type { Gallery } from "../api/gallery";
import { clockSays } from "./events";

/**
 * The list of photos of each event the person opened, so the event opens
 * offline with the pictures this phone still has. It holds what the page needs
 * and no more: no links, no names, nothing about reports. `api/watch-cached-photos.ts`
 * saves and deletes it. Each event has a file of its own, read only when that
 * event opens, so it costs a launch nothing.
 */

/** How long a list may show without the API confirming it. */
export const SAVED_LIST_LIFETIME_MS = 48 * 60 * 60 * 1000;

/** The newest few hundred photos; the rest load when the phone is back online. */
const PAGES_KEPT = 6;

/** How far a phone corrects its clock by itself. A list from later than this was saved before the clock was set back. */
const CLOCK_SLACK_MS = 10 * 60 * 1000;

const savedListSchema = z.object({
  /** Whose it is: nobody else may see it. */
  userId: z.string(),
  /** When the API last answered with all of it. */
  confirmedAt: z.number(),
  /** When the event closes, as last heard. */
  closesAt: z.string().nullable(),
  pages: z.array(
    z.object({
      photos: z.array(
        z.object({
          id: z.string(),
          createdAt: z.string(),
          addedById: z.string().nullable(),
          contentType: z.enum(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]),
          hasCopies: z.boolean(),
        }),
      ),
      nextCursor: z.string().nullable(),
    }),
  ),
});
type SavedList = z.infer<typeof savedListSchema>;

const EXTENSION = ".json";
const fileOf = (eventId: string) => new File(savedPhotoListsDirectory(), `${eventId}${EXTENSION}`);

const savedFiles = (): File[] => {
  try {
    return savedPhotoListsDirectory()
      .list()
      .filter((entry): entry is File => entry instanceof File);
  } catch {
    // No event was opened yet.
    return [];
  }
};

const deleteFile = (find: () => File) => {
  try {
    const file = find();
    if (file.exists) file.delete();
  } catch {
    // It is too old to show soon, and another account never sees it.
  }
};

const isTooOld = (time: number, now: number) => now - time >= SAVED_LIST_LIFETIME_MS || time - now > CLOCK_SLACK_MS;

export const forgetPhotoList = (eventId: string) => deleteFile(() => fileOf(eventId));

const read = (eventId: string): SavedList | null => {
  try {
    const file = fileOf(eventId);
    return file.exists ? savedListSchema.parse(JSON.parse(file.textSync())) : null;
  } catch {
    // Unreadable: the next answer saves it again.
    forgetPhotoList(eventId);
    return null;
  }
};

const write = (eventId: string, list: SavedList) => {
  try {
    savedPhotoListsDirectory().create({ intermediates: true, idempotent: true });
    fileOf(eventId).write(JSON.stringify(list));
  } catch {
    // A full disk, and perhaps half a file.
    forgetPhotoList(eventId);
  }
};

/** Whether loading this list's last page changes nothing that is saved. */
export const isPastSavedPages = ({ pages }: Gallery) => pages.length > PAGES_KEPT;

/** Saves the event's photos, of everyone and every day, as the API listed them. */
export const savePhotoList = (
  eventId: string,
  { userId, closesAt }: Pick<SavedList, "userId" | "closesAt">,
  { pages }: Gallery,
) => {
  if (pages.every(({ items }) => items.length === 0)) return forgetPhotoList(eventId);
  const confirmedAt = Math.min(...pages.map(({ signedAt }) => signedAt));
  // Some of it is still from this phone's own list, which stays as it is.
  if (confirmedAt === 0) return;
  write(eventId, {
    userId,
    confirmedAt,
    closesAt,
    pages: pages.slice(0, PAGES_KEPT).map(({ items, nextCursor }) => ({
      photos: items.map(({ id, createdAt, addedById, contentType, displayUrl }) => ({
        id,
        createdAt,
        addedById,
        contentType,
        hasCopies: displayUrl !== null,
      })),
      nextCursor,
    })),
  });
};

/**
 * The event's photos as they were last listed, for before the API's first
 * answer. With a network that is the first page: the API is asked for every
 * page that shows, one after the other, before any of it is new. `whole` is for
 * when it turned out not to answer.
 */
export const savedPhotoList = (
  eventId: string,
  userId: string,
  { now = Date.now(), whole = !onlineManager.isOnline() }: { now?: number; whole?: boolean } = {},
): Gallery | undefined => {
  const list = read(eventId);
  if (!list) return undefined;
  // By the clock, as on the event's page: the clean-up after a start comes later than the first page may open.
  const says = clockSays({ galleryState: "OPEN", galleryClosesAt: list.closesAt }, list.confirmedAt, now);
  if (list.userId !== userId || isTooOld(list.confirmedAt, now) || says === "closed") {
    forgetPhotoList(eventId);
    return undefined;
  }
  const pages = whole ? list.pages : list.pages.slice(0, 1);
  return {
    pages: pages.map(({ photos, nextCursor }) => ({
      items: photos.map(({ hasCopies, ...photo }) => ({
        ...photo,
        eventId,
        url: savedLink(photo.id),
        thumbnailUrl: savedLink(`${photo.id}/thumbnail`),
        displayUrl: hasCopies ? savedLink(`${photo.id}/display`) : null,
      })),
      nextCursor,
      // Long ago: a download asks for a real link first.
      signedAt: 0,
    })),
    pageParams: pages.map((_, index) => pages[index - 1]?.nextCursor ?? undefined),
  };
};

/** The person is in these events and no others. */
export const keepPhotoListsOf = (eventIds: Set<string>) => {
  savedFiles()
    .filter(({ name }) => !eventIds.has(name.slice(0, -EXTENSION.length)))
    .forEach((file) => deleteFile(() => file));
};

/** Deletes the lists that are too old to show, without reading any. */
export const expirePhotoLists = (now = Date.now()) =>
  savedFiles()
    .filter(({ modificationTime }) => modificationTime !== null && isTooOld(modificationTime, now))
    .forEach((file) => deleteFile(() => file));
