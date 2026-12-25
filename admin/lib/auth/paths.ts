export const SIGN_IN_PATH = "/sign-in";
export const NO_ACCESS_PATH = "/no-access";
export const LOGIN_PATH = "/auth/login";
export const LOGOUT_PATH = "/auth/logout";
export const CALLBACK_PATH = "/auth/callback";
/** Where AI agents call. They have a key instead of a session, and the route checks it. */
export const MCP_PATH = "/mcp";

/** Any origin works: it only shows whether an address tried to leave this one. */
const ORIGIN = "https://dashboard.invalid";

/** Going back to one of these after signing in would sign the person out again or loop. */
const isSignInStep = (pathname: string) =>
  pathname === SIGN_IN_PATH || pathname === NO_ACCESS_PATH || pathname.startsWith("/auth/");

/** Where to go after signing in. It comes from the address bar, so anything but a page of this site becomes "/". */
export const safeReturnTo = (value: unknown): string => {
  if (typeof value !== "string" || !value.startsWith("/") || !URL.canParse(value, ORIGIN)) return "/";

  const { origin, pathname, search } = new URL(value, ORIGIN);
  // "/..//example.com" has our origin, but its path alone is an address on another site.
  if (origin !== ORIGIN || pathname.startsWith("//") || isSignInStep(pathname)) return "/";
  return pathname + search;
};

export type SignInNotice = "ended" | "failed";

export const signInUrl = ({ notice, returnTo = "/" }: { notice?: SignInNotice; returnTo?: string } = {}) => {
  const params = new URLSearchParams();
  if (notice) params.set("notice", notice);
  const target = safeReturnTo(returnTo);
  if (target !== "/") params.set("returnTo", target);
  return params.size ? `${SIGN_IN_PATH}?${params}` : SIGN_IN_PATH;
};
