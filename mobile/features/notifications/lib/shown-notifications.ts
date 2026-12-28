import { File, Paths } from "expo-file-system";
import * as Notifications from "expo-notifications";

/**
 * Whose messages the phone's notification list holds: the account that was
 * signed in last. On disk, because after an expired session the next sign-in
 * can come days later.
 */
const ownerFile = () => new File(Paths.document, "notifications-of.json");

const readOwner = (): string | null => {
  try {
    const file = ownerFile();
    return file.exists ? ((JSON.parse(file.textSync()) as { userId?: string }).userId ?? null) : null;
  } catch {
    return null;
  }
};

const clearShown = () => {
  Notifications.dismissAllNotificationsAsync().catch(() => {
    // Not available here (web): nothing is shown.
  });
};

/** `userId` is signed in: what is left of someone else goes, and their own messages stay. */
export const keepShownOnlyFor = (userId: string): void => {
  const owner = readOwner();
  if (owner === userId) return;
  if (owner) clearShown();
  try {
    ownerFile().write(JSON.stringify({ userId }));
  } catch {
    // Can't write: the next sign-in can't tell whose messages are there.
  }
};

/** The account left this phone for good: its messages go, where the next person could read them. */
export const forgetShown = (): void => {
  clearShown();
  try {
    const file = ownerFile();
    if (file.exists) file.delete();
  } catch {
    // Left behind, it only clears an empty list at the next sign-in.
  }
};
