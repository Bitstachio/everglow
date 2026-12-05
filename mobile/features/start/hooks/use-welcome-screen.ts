import { useAuth } from "@/context/auth-context";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";

/**
 * Welcome. Create an account and Sign in both open Auth0 Universal Login; the
 * first lands on its sign-up screen. Cancelling the browser does nothing.
 * After a 401 the route carries `signedOut=1` and the welcome opens with the
 * signed-out slip (01.8), or `deleting=1` when the account is being deleted,
 * with a slip that says so instead.
 */
export const useWelcomeScreen = () => {
  const { login, signup, isLoading } = useAuth();
  const { t } = useTranslation(["start", "common"]);
  const { signedOut, deleting } = useLocalSearchParams<{ signedOut?: string; deleting?: string }>();
  const [dialogDismissed, setDialogDismissed] = useState(false);

  const run = (action: () => Promise<void>) => async () => {
    try {
      await action();
    } catch (err) {
      Alert.alert(
        t("start:welcome.failedTitle"),
        err instanceof Error && err.message ? err.message : t("common:actions.tryAgain"),
      );
    }
  };

  const onSignIn = run(login);

  return {
    isLoading,
    onCreateAccount: run(signup),
    onSignIn,
    showSignedOut: signedOut === "1" && deleting !== "1" && !dialogDismissed,
    showDeleting: deleting === "1" && !dialogDismissed,
    onDismissSignedOut: () => setDialogDismissed(true),
    onSignInAgain: () => {
      setDialogDismissed(true);
      void onSignIn();
    },
  };
};
