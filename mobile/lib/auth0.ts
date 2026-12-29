import NetInfo from "@react-native-community/netinfo";
import Auth0, { parseIdToken, type User } from "react-native-auth0";
import * as WebBrowser from "expo-web-browser";
import { AUTH0_CUSTOM_SCHEME, env } from "@/lib/env";

export { isDatabaseIdentity } from "./auth0-identity";
export { AUTH0_CUSTOM_SCHEME };

const AUTH0_DOMAIN = env.EXPO_PUBLIC_AUTH0_DOMAIN;
const AUTH0_CLIENT_ID = env.EXPO_PUBLIC_AUTH0_CLIENT_ID;
const AUTH0_AUDIENCE = env.EXPO_PUBLIC_AUTH0_AUDIENCE;

// Return URL for openAuthSessionAsync. List on Allowed Callback URLs. Not sent
// as Auth0 ticket result_url (New Universal Login forbids that with client_id).
export const PASSWORD_CHANGE_RESULT_URL = env.EXPO_PUBLIC_AUTH0_PASSWORD_CHANGE_RESULT_URL;

// `offline_access` is required for the credentials manager to obtain a refresh
// token and silently renew the access token after it expires.
export const AUTH0_SCOPE = "openid profile email offline_access";

// The app's one Auth0 client: every sign-in, sign-out and token read goes
// through it, so nothing else holds its own idea of who is signed in.
export const auth0 = new Auth0({ domain: AUTH0_DOMAIN, clientId: AUTH0_CLIENT_ID });

/** Who Auth0 says is signed in, from the ID token: the subject, email and name. */
export type SignedInIdentity = Pick<User, "sub" | "email" | "name">;

const identityFrom = (idToken: string): SignedInIdentity => {
  const { sub, email, name } = parseIdToken(idToken);
  return { sub, email, name };
};

export const isAuth0Configured = (): boolean => {
  return Boolean(AUTH0_DOMAIN && AUTH0_CLIENT_ID && AUTH0_AUDIENCE);
};

export const isUserCancellation = (error: unknown): boolean => {
  const err = error as { code?: string; name?: string; message?: string } | undefined;
  if (!err) return false;
  return err.code === "USER_CANCELLED" || err.code === "a0.session.user_cancelled" || /cancel/i.test(err.message ?? "");
};

/**
 * Launch Auth0 Universal Login. Pass `signup: true` to land users on the
 * sign-up screen, and `freshLogin: true` to show the page also to someone the
 * browser still has a session for, instead of signing them in again. On success
 * the credentials are persisted in the native credentials manager, and the
 * identity they carry is returned.
 */
export const loginWithUniversalLogin = async (options?: {
  signup?: boolean;
  freshLogin?: boolean;
}): Promise<SignedInIdentity> => {
  const additionalParameters = {
    ...(options?.signup ? { screen_hint: "signup" } : {}),
    ...(options?.freshLogin ? { prompt: "login" } : {}),
  };
  const credentials = await auth0.webAuth.authorize(
    {
      scope: AUTH0_SCOPE,
      audience: AUTH0_AUDIENCE,
      additionalParameters,
    },
    { customScheme: AUTH0_CUSTOM_SCHEME },
  );

  await auth0.credentialsManager.saveCredentials(credentials);
  return identityFrom(credentials.idToken);
};

/**
 * The answers that mean the login is over, by the library's own `type`. It is the
 * same on both platforms: iOS passes on Auth0's code (`invalid_grant`) and Android
 * its own (`RENEW_FAILED`), and the library reads both as RENEW_FAILED. An Auth0
 * outage, a rate limit, a timeout or no network comes as another type.
 */
const SESSION_OVER_TYPES = new Set(["RENEW_FAILED", "NO_REFRESH_TOKEN", "NO_CREDENTIALS", "SESSION_EXPIRED"]);

/**
 * The one rule for a failed renewal: true only when the login is over. Any other
 * error says nothing about the session, so the person stays signed in.
 */
const isSessionOver = (error: unknown): boolean =>
  SESSION_OVER_TYPES.has((error as { type?: string } | undefined)?.type ?? "");

/**
 * The identity in the stored credentials. Null when there is no usable session,
 * and undefined when Auth0 couldn't say: offline, or a renewal that got no answer.
 */
export const getSignedInIdentity = async (): Promise<SignedInIdentity | null | undefined> => {
  try {
    const credentials = await auth0.credentialsManager.getCredentials();
    return credentials.idToken ? identityFrom(credentials.idToken) : null;
  } catch (error) {
    return isSessionOver(error) ? null : undefined;
  }
};

/**
 * Revoke the stored refresh token at Auth0, so a copy taken off the phone stops
 * working: clearing the credentials manager only forgets it here. Best effort.
 * Offline, or a token Auth0 already revoked, is logged and the sign-out goes on.
 */
const revokeRefreshToken = async (): Promise<void> => {
  try {
    const { refreshToken } = await auth0.credentialsManager.getCredentials();
    if (refreshToken) await auth0.auth.revoke({ refreshToken });
  } catch (error) {
    const { code, name } = (error ?? {}) as { code?: string; name?: string };
    console.warn("auth.sign_out.revoke_failed", { reason: code ?? name ?? "unknown" });
  }
};

/** Revoke the refresh token, then clear the Auth0 web session and locally stored credentials. */
export const logoutFromAuth0 = async (): Promise<void> => {
  try {
    await revokeRefreshToken();
    await auth0.webAuth.clearSession(undefined, { customScheme: AUTH0_CUSTOM_SCHEME });
  } finally {
    await clearLocalCredentials();
  }
};

const RENEWAL_OFFLINE = "TokenRenewalOffline";
const RENEWAL_UNANSWERED = "TokenRenewalUnanswered";

/** True for the error `getAccessToken` throws when the token can't be renewed without a network. */
export const isTokenRenewalOffline = (error: unknown): boolean =>
  error instanceof Error && error.name === RENEWAL_OFFLINE;

const isOffline = async (): Promise<boolean> => {
  try {
    const state = await NetInfo.fetch();
    return state.isConnected === false || state.isInternetReachable === false;
  } catch {
    return false;
  }
};

/**
 * Return a valid access token, transparently refreshing it via the stored
 * refresh token when expired. Returns null when the login is over.
 *
 * A renewal that fails for any other reason throws, online or not (see
 * `isTokenRenewalOffline`): sent without a token, the request would answer 401
 * and sign the person out because Auth0 was busy or the network was patchy.
 */
export const getAccessToken = async (): Promise<string | null> => {
  try {
    if (!(await auth0.credentialsManager.hasValidCredentials())) return null;
    const credentials = await auth0.credentialsManager.getCredentials();
    return credentials?.accessToken ?? null;
  } catch (error) {
    if (isSessionOver(error)) return null;
    throw Object.assign(new Error("The session can't be renewed right now", { cause: error }), {
      name: (await isOffline()) ? RENEWAL_OFFLINE : RENEWAL_UNANSWERED,
    });
  }
};

/** Whether credentials are stored on this phone. When the phone can't say, the person stays signed in. */
export const hasValidSession = async (): Promise<boolean> => {
  try {
    return await auth0.credentialsManager.hasValidCredentials();
  } catch {
    return true;
  }
};

export const clearLocalCredentials = async (): Promise<void> => {
  try {
    await auth0.credentialsManager.clearCredentials();
  } catch {
    // No credentials to clear.
  }
};

/**
 * Open an Auth0 password-change ticket in the system auth browser
 * (ASWebAuthenticationSession / Chrome Custom Tabs) — the same class Universal
 * Login uses. Not a WebView.
 */
export const openPasswordChangeTicket = async (ticketUrl: string): Promise<WebBrowser.WebBrowserAuthSessionResult> => {
  return WebBrowser.openAuthSessionAsync(ticketUrl, PASSWORD_CHANGE_RESULT_URL);
};

/**
 * Whether Auth0 still accepts this session, asked right after the password page
 * closes. A password change can revoke the refresh token, but the access token on
 * the phone works until it expires, so this renews it instead of reading it back.
 * Only a refusal is false. Offline, or with Auth0 out of reach, nothing is known
 * and the person stays signed in. Callers end a refused session through the auth
 * context (`endExpiredSession`), which also clears the account on this phone.
 */
export const sessionStillValid = async (): Promise<boolean> => {
  try {
    if (!(await auth0.credentialsManager.hasValidCredentials())) return false;
    const forceRefresh = true;
    await auth0.credentialsManager.getCredentials(undefined, undefined, undefined, forceRefresh);
    return true;
  } catch (error) {
    return !isSessionOver(error);
  }
};
