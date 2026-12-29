import { Image } from "expo-image";
import { Platform } from "react-native";
import { removeCachedPhotosFiles } from "./cached-photos-file";

/**
 * How many bytes of decoded pictures an iPhone keeps in memory. Without a
 * limit it keeps every one until iOS runs low: about 13 MB for a photo's
 * screen-sized copy and 49 MB for a 12-megapixel original.
 */
export const IMAGE_MEMORY_LIMIT_BYTES = 150_000_000;

/**
 * Limits the pictures kept in memory. What goes is read from the phone's disk
 * again, not downloaded, and a picture on screen always stays. Android has a
 * limit of its own, and no such setting.
 */
export const limitImageMemory = () => {
  if (Platform.OS !== "ios") return;
  Image.configureCache({ maxMemoryCost: IMAGE_MEMORY_LIMIT_BYTES });
};

/**
 * Forgets every image this phone loaded: thumbnails of other people's photos,
 * covers, avatars. Run when an account leaves the phone, and when the app starts
 * with nobody signed in, so the next person signed in can't be shown them from the cache. They load again from the API.
 */
export const clearImageCaches = () => {
  for (const clear of [() => Image.clearMemoryCache(), () => Image.clearDiskCache()]) {
    try {
      void clear().catch(() => undefined);
    } catch {
      // No native image module (tests, web): nothing cached to clear.
    }
  }
  // The record of what was in there, and the lists of photos.
  removeCachedPhotosFiles();
};
