import { useIsMounted } from "@/hooks/use-is-mounted";
import { onAccountCleared } from "@/lib/account-cleared";
import { getErrorMessage } from "@/lib/api/errors";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useUnblockMutation } from "../api/mutations";

/**
 * Unblocks someone, also while another person's unblock is still being sent,
 * and says so if it fails. Not with `mutate`: its callbacks don't run once the
 * next unblock has started. After the page is left one message is enough,
 * however many failed. Resolves to whether there is a success to show.
 */
export const useUnblock = () => {
  const { t } = useTranslation("you");
  const { mutateAsync } = useUnblockMutation();
  const isMounted = useIsMounted();
  const running = useRef(new Set<string>());
  const toldAway = useRef(false);

  return async (userId: string): Promise<boolean> => {
    if (running.current.has(userId)) return false;
    running.current.add(userId);
    let signedOut = false;
    const stopListening = onAccountCleared(() => {
      signedOut = true;
    });
    try {
      await mutateAsync(userId);
      return isMounted();
    } catch (error) {
      if (signedOut || toldAway.current) return false;
      toldAway.current = !isMounted();
      Alert.alert(t("blocked.failedTitle"), getErrorMessage(error));
      return false;
    } finally {
      stopListening();
      running.current.delete(userId);
    }
  };
};
