import { onlineManager } from "@tanstack/react-query";
import i18n from "@/i18n/instance";
import { createConnectionError, getErrorMessage } from "@/lib/api/errors";
import { env } from "@/lib/env";

export type SignInFailure = "network" | "keychain" | "refused" | "unknown";

type LibraryError = { type?: string; code?: string; message?: string };

/** What went wrong, as one of a few fixed words: nothing of the library's own message leaves this function. */
export const signInFailure = (error: unknown): SignInFailure => {
  const { type = "", code = "", message = "" } = (error ?? {}) as LibraryError;
  if (["STORE_FAILED", "CRYPTO_EXCEPTION"].includes(type) || /keychain|keystore|OSStatus|errSec/i.test(message))
    return "keychain";
  // An iPhone has no type for a request without an answer. Only the message names Apple's network errors.
  if (type === "NETWORK_ERROR" || message.includes("NSURLErrorDomain") || !onlineManager.isOnline()) return "network";
  if (type === "ACCESS_DENIED" || code === "unauthorized") return "refused";
  return "unknown";
};

/**
 * What to say when signing in fails. Auth0's own messages are for developers and aren't shown: a wrong password and a
 * blocked account are told on its page in the browser, and never get here. The app built for the phone tests adds the
 * kind of failure, which they read from the screen.
 */
export const signInFailureMessage = (error: unknown, isPhoneTest = env.EXPO_PUBLIC_SMOKE_TEST === "1"): string => {
  const failure = signInFailure(error);
  const words =
    failure === "network" ? getErrorMessage(createConnectionError(error)) : i18n.t("error.generic", { ns: "common" });
  return isPhoneTest ? `${words} (${failure})` : words;
};

/** For the log: the kind of failure and the library's name for it. Its message can hold an email address or a token. */
export const describeSignInFailure = (error: unknown): string =>
  [signInFailure(error), (error as LibraryError | undefined)?.type].filter(Boolean).join(" ");
