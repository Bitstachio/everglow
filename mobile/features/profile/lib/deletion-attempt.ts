import { onAccountCleared } from "@/lib/account-cleared";
import type { DeleteAccountPhotoPolicy } from "../types";

/**
 * What this phone knows about deleting the account. The API finishes a deletion
 * with its first photos choice, so once a request was sent no other choice may
 * be offered or promised, also after leaving the screen and coming back.
 */
type DeletionAttempt = { choice: DeleteAccountPhotoPolicy | null };

let attempt: DeletionAttempt = { choice: null };

/** The account's own: an answer that comes after the account was cleared changes the old one, which nothing reads. */
export const deletionAttempt = () => attempt;

onAccountCleared(() => {
  attempt = { choice: null };
});
