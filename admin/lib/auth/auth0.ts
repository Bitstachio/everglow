import "server-only";
import { AccessTokenError } from "@auth0/nextjs-auth0/errors";
import { Auth0Client } from "@auth0/nextjs-auth0/server";
import { connection, NextResponse } from "next/server";
import { CALLBACK_PATH, LOGIN_PATH, LOGOUT_PATH, safeReturnTo, signInUrl } from "@/lib/auth/paths";
import { IDLE_LIMIT, TOTAL_LIMIT } from "@/lib/auth/session-limits";
import { getEnv } from "@/lib/env";

const createClient = () => {
  const env = getEnv();

  return new Auth0Client({
    appBaseUrl: env.APP_BASE_URL,
    clientId: env.AUTH0_CLIENT_ID,
    clientSecret: env.AUTH0_CLIENT_SECRET,
    domain: env.AUTH0_DOMAIN,
    secret: env.AUTH0_SECRET,
    routes: { login: LOGIN_PATH, logout: LOGOUT_PATH, callback: CALLBACK_PATH },
    authorizationParameters: {
      audience: env.AUTH0_AUDIENCE,
      // Straight to Google. A convenience only: Auth0 and the API decide who gets in.
      connection: "google-oauth2",
      // Ask which Google account each time, or someone on the wrong one could never switch.
      prompt: "select_account",
      // No offline_access: a session ends within 12 hours, so there is no refresh token to keep safe.
      scope: "openid profile email",
    },
    // The library can hand the access token to the browser. Ours stays on the server.
    enableAccessTokenEndpoint: false,
    session: {
      rolling: true,
      inactivityDuration: IDLE_LIMIT,
      absoluteDuration: TOTAL_LIMIT,
      cookie: {
        // Lax, not strict: a strict cookie isn't sent on the way back from Auth0, which would loop.
        sameSite: "lax",
        secure: new URL(env.APP_BASE_URL).protocol === "https:",
        path: "/",
      },
    },
    onCallback: async (error, context) => {
      const target = error ? signInUrl({ notice: "failed" }) : safeReturnTo(context.returnTo);
      // The code only: the message can repeat what the address bar said.
      if (error) console.warn(`Sign-in failed: ${error.code}`);
      return NextResponse.redirect(new URL(target, env.APP_BASE_URL));
    },
  });
};

let client: Auth0Client | undefined;

/** Made on first use, because a build has no variables. */
export const getAuth0 = (): Auth0Client => (client ??= createClient());

/** The signed-in person's access token for the API, or null when they have to sign in again. */
export const getAccessToken = async (): Promise<string | null> => {
  // Waits for a real visitor. Without it a build would try to sign in, with no variables.
  await connection();
  try {
    return (await getAuth0().getAccessToken()).token;
  } catch (error) {
    if (error instanceof AccessTokenError) return null;
    throw error;
  }
};
