import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { getAuth0 } from "@/lib/auth/auth0";
import {
  CALLBACK_PATH,
  LOGIN_PATH,
  LOGOUT_PATH,
  MCP_PATH,
  safeReturnTo,
  SIGN_IN_PATH,
  signInUrl,
} from "@/lib/auth/paths";
import { isRenewalDue } from "@/lib/auth/session-limits";
import { SESSION_OVER } from "@/lib/auth/session-over";
import { getEnv } from "@/lib/env";

const redirectTo = (path: string) => NextResponse.redirect(new URL(path, getEnv().APP_BASE_URL));

/**
 * The library forwards whatever is in the address to Auth0, so a link could swap the connection or the audience.
 * Only what we set ourselves goes through.
 */
const withQuery = (request: NextRequest, query: Record<string, string>) => {
  const url = new URL(request.nextUrl.pathname, getEnv().APP_BASE_URL);
  url.search = new URLSearchParams(query).toString();
  return new NextRequest(url, { headers: request.headers, method: request.method });
};

/** The library answers a failure with a bare line of text. Keep its cookies, but show our own page. */
const orSignInPage = (response: NextResponse, path: string) => {
  if (response.status < 400) return response;
  const redirect = redirectTo(path);
  response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  return redirect;
};

const logIn = async (request: NextRequest) => {
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get("returnTo"));
  const response = await getAuth0().middleware(withQuery(request, { returnTo }));
  return orSignInPage(response, signInUrl({ notice: "failed", returnTo }));
};

const logOut = async (request: NextRequest) => {
  const returnTo = new URL(SIGN_IN_PATH, getEnv().APP_BASE_URL).toString();
  return orSignInPage(await getAuth0().middleware(withQuery(request, { returnTo })), SIGN_IN_PATH);
};

/** Paths the library would answer itself: the access token, the profile, other ways to sign in, Auth0's own APIs. */
const isUnusedLibraryPath = (pathname: string) => /^\/(auth|me|my-org)\//.test(pathname);

const isPageView = ({ method }: NextRequest) => method === "GET" || method === "HEAD";

/** Browsers name the page a request comes from on everything but a page view, and no page can change what they say. */
const isFromHere = (request: NextRequest) => request.headers.get("origin") === new URL(getEnv().APP_BASE_URL).origin;

type PageHeaders = Record<string, string>;

/** Lets the request go on to its page, with headers that only the page sees. Keeps the cookies of a renewed session. */
const goOn = (request: NextRequest, pageHeaders: PageHeaders, renewed?: NextResponse) => {
  const headers = new Headers(request.headers);
  Object.entries(pageHeaders).forEach(([name, value]) => headers.set(name, value));
  return NextResponse.next({ headers: renewed?.headers, request: { headers } });
};

/** Runs before every page and route. Everything needs a session unless it is named here, so a new page is protected. */
export const guard = async (request: NextRequest, pageHeaders: PageHeaders = {}): Promise<NextResponse> => {
  const { pathname, search } = request.nextUrl;

  if (pathname === LOGIN_PATH) return logIn(request);
  if (pathname === LOGOUT_PATH) return logOut(request);
  if (pathname === CALLBACK_PATH) return getAuth0().middleware(request);
  if (isUnusedLibraryPath(pathname)) return new NextResponse(null, { status: 404 });
  if (pathname === SIGN_IN_PATH) return goOn(request, pageHeaders);
  // This one address exactly, and it never looks at the session: features/mcp/answer-agent.ts decides who gets in.
  if (pathname === MCP_PATH) return NextResponse.next();

  const session = await getAuth0().getSession(request);
  const isSignedIn = session !== null && session.tokenSet.expiresAt > Date.now() / 1000;
  if (!isSignedIn) {
    return isPageView(request)
      ? redirectTo(signInUrl({ returnTo: pathname + search }))
      : // Next.js only hands the words to the page when the type is exactly this.
        new NextResponse(SESSION_OVER, { status: 401, headers: { "content-type": "text/plain" } });
  }

  // Another site could otherwise use the session of someone who visits it to change something, or to log a view.
  if (!isPageView(request) && !isFromHere(request)) return new NextResponse(null, { status: 403 });

  // Not one of the library's own paths, so all this does is restart the idle hour.
  return goOn(request, pageHeaders, isRenewalDue(session) ? await getAuth0().middleware(request) : undefined);
};
