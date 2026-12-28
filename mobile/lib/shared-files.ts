import { File, Paths } from "expo-file-system";

/** What the name of every photo handed to the share sheet starts with, in the app's cache folder. */
export const SHARED_FILE_PREFIX = "everglow-share-";

/**
 * Deletes the photos left from the last share, also from before the app was
 * last closed. Run when an account leaves the phone, and when the app starts
 * with nobody signed in.
 */
export const clearSharedFiles = () => {
  let items: ReturnType<typeof Paths.cache.list>;
  try {
    items = Paths.cache.list();
  } catch {
    return;
  }
  for (const item of items) {
    if (!(item instanceof File) || !item.name.startsWith(SHARED_FILE_PREFIX)) continue;
    try {
      item.delete();
    } catch {
      // Already gone; the cache is the system's to clear anyway.
    }
  }
};
