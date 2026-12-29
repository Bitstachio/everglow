import { Directory, File, Paths } from "expo-file-system";

/** The record of which photos this phone may have pictures of (`features/events/api/watch-cached-photos.ts`). */
export const cachedPhotosFile = () => new File(Paths.cache, "cached-photos.json");

/** The photo lists events open with offline, a file for each (`features/events/lib/saved-photo-lists.ts`). */
export const savedPhotoListsDirectory = () => new Directory(Paths.cache, "photo-lists");

const remove = (what: () => File | Directory) => {
  try {
    what().delete();
  } catch {
    // There is none.
  }
};

export const removeSavedPhotoLists = () => remove(savedPhotoListsDirectory);

/** Run when an account leaves the phone, and when the app starts with nobody signed in. */
export const removeCachedPhotosFiles = () => {
  remove(cachedPhotosFile);
  removeSavedPhotoLists();
};
