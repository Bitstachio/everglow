import { useAuth } from "@/context/auth-context";
import { useIsMounted } from "@/hooks/use-is-mounted";
import { getErrorMessage } from "@/lib/api/errors";
import { isDatabaseIdentity } from "@/lib/auth0-identity";
import { openPasswordChangeTicket, sessionStillValid } from "@/lib/auth0";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useCreatePasswordChangeTicketMutation } from "../api/mutations";

/**
 * Signed-in password change: mint a ticket from the API, open Auth0's hosted
 * page in the system auth browser, then ask Auth0 whether the session still
 * stands. A password change can revoke the refresh token — when that happens the
 * auth context ends the session like a 401, clearing the account and its cache,
 * rather than trying to keep a dead session.
 */
export const useChangePassword = () => {
  const { t } = useTranslation(["you", "common"]);
  const { identity, endExpiredSession } = useAuth();
  const { mutateAsync: createTicket, isPending } = useCreatePasswordChangeTicketMutation();
  const [isOpeningBrowser, setIsOpeningBrowser] = useState(false);
  const inFlight = useRef(false);
  const isMounted = useIsMounted();

  const canChangePassword = isDatabaseIdentity(identity?.sub);
  const isChangingPassword = isPending || isOpeningBrowser;

  const handleChangePassword = async () => {
    if (!canChangePassword || inFlight.current) return;
    inFlight.current = true;

    try {
      const { ticketUrl } = await createTicket();
      // They left before the page could open; it would come up over another screen.
      // Nothing reads the flags below once the screen is gone.
      if (!isMounted()) return;
      setIsOpeningBrowser(true);
      await openPasswordChangeTicket(ticketUrl);

      const stillValid = await sessionStillValid();
      if (!stillValid) await endExpiredSession();
    } catch (error) {
      if (isMounted()) Alert.alert(t("index.passwordFailed"), getErrorMessage(error, t("common:actions.tryAgain")));
    }
    // Not in a `finally`: React Compiler skips a hook with one, and You would redraw every row with it.
    setIsOpeningBrowser(false);
    inFlight.current = false;
  };

  return {
    canChangePassword,
    isChangingPassword,
    handleChangePassword,
  };
};
