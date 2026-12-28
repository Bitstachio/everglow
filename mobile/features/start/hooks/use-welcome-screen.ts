import { useAuth } from "@/context/auth-context";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";

/**
 * Welcome. Create an account and Sign in both open Auth0 Universal Login; the
 * first lands on its sign-up screen. Cancelling the browser does nothing.
 * After a 401 the route carries `signedOut=1` and the welcome opens with the
 * signed-out slip, `signedOut=password` when a password change ended the
 * session, so the slip says why, or `deleting=1` when the account is being deleted,
 * with a slip that says so instead.
 */
export const useWelcomeScreen = () => {
  const { login, signup, isLoading } = useAuth();
  const { t } = useTranslation(["start", "common"]);
  const { signedOut, deleting } = useLocalSearchParams<{ signedOut?: string; deleting?: string }>();
  const [dialogDismissed, setDialogDismissed] = useState(false);
  const { start, finish } = useOneAtATime();
  // Both ways in share the account's loading state; the spinner belongs on the one that was tapped.
  const [tapped, setTapped] = useState<"create" | "signIn" | null>(null);

  const run = (way: "create" | "signIn", action: () => Promise<void>) => async () => {
    if (!start()) return;
    setTapped(way);
    try {
      await action();
    } catch (err) {
      Alert.alert(
        t("start:welcome.failedTitle"),
        err instanceof Error && err.message ? err.message : t("common:actions.tryAgain"),
      );
    } finally {
      finish();
      setTapped(null);
    }
  };

  const onSignIn = run("signIn", login);

  return {
    isLoading,
    isCreating: isLoading && tapped !== "signIn",
    isSigningIn: isLoading && tapped === "signIn",
    onCreateAccount: run("create", signup),
    onSignIn,
    signedOutBody: signedOut === "password" ? t("start:signedOut.passwordBody") : t("start:signedOut.body"),
    showSignedOut: (signedOut === "1" || signedOut === "password") && deleting !== "1" && !dialogDismissed,
    showDeleting: deleting === "1" && !dialogDismissed,
    onDismissSignedOut: () => setDialogDismissed(true),
    onSignInAgain: () => {
      setDialogDismissed(true);
      void onSignIn();
    },
  };
};
