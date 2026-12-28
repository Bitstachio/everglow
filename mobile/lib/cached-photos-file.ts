import { Directory, File, Paths } from "expo-file-system";

const directory = () => new Directory(Paths.cache, "photos");
const file = () => new File(directory(), "cached.json");

/**
 * The record of which photos this phone may have pictures of
 * (`features/events/lib/cached-photos.ts`). Null when there is none; throws
 * when it can't be read.
 */
export const readCachedPhotosFile = (): unknown => (file().exists ? JSON.parse(file().textSync()) : null);

export const writeCachedPhotosFile = (record: object) => {
  directory().create({ intermediates: true, idempotent: true });
  file().write(JSON.stringify(record));
};

/** Run when an account leaves the phone, and when the app starts with nobody signed in. */
export const removeCachedPhotosFile = () => {
  try {
    if (file().exists) file().delete();
  } catch {
    // The cache is the system's to clear anyway, and the record holds only ids and times.
  }
};
