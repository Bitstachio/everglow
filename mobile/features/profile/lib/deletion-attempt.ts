import { onAccountCleared } from "@/lib/account-cleared";
import type { DeleteAccountPhotoPolicy } from "../types";

/**
 * The photos choice a deletion may have started with. The API finishes a
 * deletion with its first choice, so no later one may be offered or promised,
 * also after leaving the screen and coming back.
 */
let choice: DeleteAccountPhotoPolicy | null = null;

export const startedDeletionChoice = () => choice;

export const setStartedDeletionChoice = (next: DeleteAccountPhotoPolicy | null) => {
  choice = next;
};

onAccountCleared(() => setStartedDeletionChoice(null));
