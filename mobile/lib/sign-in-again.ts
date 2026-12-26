import i18n from "@/i18n/instance";
import { isSignInCheckError } from "@/lib/api/errors";
import { Alert } from "react-native";

let onSignInAgain: (() => void) | null = null;

/** Wired from the auth context, which owns the session. */
export const setSignInAgainHandler = (handler: (() => void) | null): void => {
  onSignInAgain = handler;
};

/**
 * The way out when the login can't be checked: ends the session like a 401 and
 * opens the welcome. Photos waiting to upload stay on this phone for the same
 * person. Signing out from You deletes them, so never send someone there.
 */
export const signInAgain = (): void => onSignInAgain?.();

/**
 * For an action that failed. When the login couldn't be checked, says so with
 * "Sign in again" and returns true; any other error is left to the caller.
 */
export const offerSignInAgain = (error: unknown): boolean => {
  if (!isSignInCheckError(error)) return false;
  Alert.alert(i18n.t("signInCheck.title", { ns: "common" }), i18n.t("signInCheck.body", { ns: "common" }), [
    { text: i18n.t("actions.notNow", { ns: "common" }), style: "cancel" },
    { text: i18n.t("signInCheck.signIn", { ns: "common" }), onPress: signInAgain },
  ]);
  return true;
};
