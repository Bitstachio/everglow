import { onlineManager } from "@tanstack/react-query";
import i18n from "@/i18n/instance";
import { createConnectionError, getErrorMessage } from "@/lib/api/errors";

/** Email addresses, and runs long enough to be a token, a code or a state. */
const PRIVATE = /[^\s"'<>()=:,]+@[^\s"'<>(),]+|[\w.~+/-]{24,}/g;

/**
 * What to say when signing in fails. Auth0's own messages are for developers and aren't shown: a wrong password and a
 * blocked account are told on its page in the browser, and never get here.
 */
export const signInFailureMessage = (error: unknown): string => {
  const { type } = (error ?? {}) as { type?: string };
  return type === "NETWORK_ERROR" || !onlineManager.isOnline()
    ? getErrorMessage(createConnectionError(error))
    : i18n.t("error.generic", { ns: "common" });
};

/** The same failure for the log, without email addresses and tokens. */
export const describeSignInFailure = (error: unknown): string => {
  const { type, code, message } = (error ?? {}) as { type?: string; code?: string; message?: string };
  return [type, code, message?.replace(PRIVATE, "…")].filter(Boolean).join(" | ");
};
