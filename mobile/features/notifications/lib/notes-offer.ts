import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";

/**
 * That the system has shown its prompt on this phone, for Android, which reads
 * the same before the prompt and after one refusal. iOS says so itself, and is
 * right where this file isn't: a new iPhone gets the file from the old one's
 * backup, but has not asked yet.
 */
const askedFile = () => new File(Paths.document, "notes-asked.json");

/**
 * When this phone last said "Not now" to 06.6. Per phone, because the
 * permission is. Kept in the app's documents, not the Keychain: a reinstall
 * resets the system permission, and it must reset this with it.
 */
const notNowFile = () => new File(Paths.document, "notes-not-now.json");

/** How long "Not now" holds before joining or creating an event offers notes again. */
export const NOTES_OFFER_AGAIN_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

const readNotNow = (): number | null => {
  try {
    const file = notNowFile();
    if (!file.exists) return null;
    const at = Date.parse((JSON.parse(file.textSync()) as { at?: string }).at ?? "");
    return Number.isNaN(at) ? null : at;
  } catch {
    return null;
  }
};

const hasAsked = (): boolean => {
  try {
    return askedFile().exists;
  } catch {
    return false;
  }
};

/** Whether joining or creating an event may offer notes: the system hasn't asked, and "Not now" was never said, or long enough ago. */
export const mayOfferNotes = (now: Date = new Date()): boolean => {
  if (Platform.OS === "android" && hasAsked()) return false;
  const at = readNotNow();
  return at === null || now.getTime() - at >= NOTES_OFFER_AGAIN_AFTER_MS;
};

export const rememberAsked = (): void => {
  try {
    askedFile().write(JSON.stringify({ asked: true }));
  } catch {
    // Can't write: the next event may offer it again.
  }
};

export const rememberNotNow = (now: Date = new Date()): void => {
  try {
    notNowFile().write(JSON.stringify({ at: now.toISOString() }));
  } catch {
    // Can't write: the next event may offer it again.
  }
};
