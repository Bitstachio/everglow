import { File, Paths } from "expo-file-system";

/** The record of which photos this phone may have pictures of (`features/events/api/watch-cached-photos.ts`). */
export const cachedPhotosFile = () => new File(Paths.cache, "cached-photos.json");

export const removeCachedPhotosFile = () => {
  try {
    cachedPhotosFile().delete();
  } catch {
    // There is none.
  }
};
