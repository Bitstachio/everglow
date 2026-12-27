import { onAccountCleared } from "@/lib/account-cleared";
import { getErrorCode } from "@/lib/api/errors";
import { useCallback } from "react";
import { Alert } from "react-native";
import { useIsMounted } from "./use-is-mounted";

/** The session is over: the app signs this phone out and says why itself. */
const SESSION_OVER_CODES = new Set([
  "UNAUTHORIZED",
  "ACCOUNT_SUSPENDED",
  "ACCOUNT_DELETION_IN_PROGRESS",
  "ACCOUNT_DELETED",
]);

export type AwayMessage = { title: string; body?: string };

/**
 * For a change someone can walk away from. While the page is there, a failed
 * request rejects as usual and the page shows it. After they have left, one
 * message says it over whatever is open, because they would think it went
 * through. `messageFor` gives its words, or null to stay quiet. Nothing is
 * said once this phone is signed out.
 *
 * Resolves to whether the request worked. `isHere` is for a page that needs
 * more than being mounted, such as being in front.
 */
export const useTellIfLeft = (isHere?: () => boolean) => {
  const isMounted = useIsMounted();

  return useCallback(
    async (request: Promise<unknown>, messageFor: (error: unknown) => AwayMessage | null): Promise<boolean> => {
      let signedOut = false;
      const stopListening = onAccountCleared(() => {
        signedOut = true;
      });
      try {
        await request;
        return true;
      } catch (error) {
        if (signedOut) return false;
        if ((isHere ?? isMounted)()) throw error;
        const message = SESSION_OVER_CODES.has(getErrorCode(error) ?? "") ? null : messageFor(error);
        if (message) Alert.alert(message.title, message.body);
        return false;
      } finally {
        stopListening();
      }
    },
    [isHere, isMounted],
  );
};
