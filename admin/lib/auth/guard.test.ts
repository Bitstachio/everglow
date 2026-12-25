// @vitest-environment node
import { generateSessionCookie } from "@auth0/nextjs-auth0/testing";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuth0 } from "@/lib/auth/auth0";
import { guard } from "@/lib/auth/guard";
import { SESSION_OVER } from "@/lib/auth/session-over";

const SECRET = "0".repeat(64);
const TOKEN = "token-that-must-stay-secret";
const BASE = "https://admin.example.com";
const HOUR = 60 * 60;
const MINUTE = 60;
const now = () => Math.floor(Date.now() / 1000);
/** Only with a clock the test moves itself. */
const pass = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

vi.mock("@/lib/env", () => ({
  getEnv: () => ({
    APP_BASE_URL: "https://admin.example.com",
    AUTH0_AUDIENCE: "https://api.example.com",
    AUTH0_CLIENT_ID: "client-id",
    AUTH0_CLIENT_SECRET: "client-secret",
    AUTH0_DOMAIN: "tenant.example.com",
    AUTH0_SECRET: "0".repeat(64),
    EVERGLOW_API_URL: "https://api.example.com",
  }),
}));

const discovery = {
  issuer: "https://tenant.example.com/",
  authorization_endpoint: "https://tenant.example.com/authorize",
  token_endpoint: "https://tenant.example.com/oauth/token",
  end_session_endpoint: "https://tenant.example.com/oidc/logout",
};

const fetchMock = vi.fn<typeof fetch>();

const signedIn = async ({ expiresIn = 24 * HOUR, age = 0 } = {}) => {
  const session = {
    user: { sub: "google-oauth2|sample" },
    tokenSet: { accessToken: TOKEN, expiresAt: now() + expiresIn, idToken: "id-token" },
    internal: { sid: "sid", createdAt: now() - age },
  };
  return `__session=${await generateSessionCookie(session, { secret: SECRET })}`;
};

const visit = (path: string, { cookie = "", method = "GET", headers = {}, pageHeaders = {} } = {}) =>
  guard(new NextRequest(new URL(path, BASE), { method, headers: { cookie, ...headers } }), pageHeaders);

const location = (response: Response) => new URL(response.headers.get("location")!);
const sessionCookie = (response: Response) =>
  response.headers.getSetCookie().find((cookie) => cookie.startsWith("__session="));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(async () => Response.json(discovery));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
});

describe("a page or route", () => {
  it.each(["/", "/no-access", "/a-page-nobody-listed", "/api/anything", "/_next/data/build/index.json"])(
    "%s sends a visitor to sign in",
    async (path) => {
      const response = await visit(path);
      expect(response.status).toBe(307);
      expect(location(response).origin).toBe(BASE);
      expect(location(response).pathname).toBe("/sign-in");
    },
  );

  it("remembers the page asked for", async () => {
    const target = location(await visit("/reports?status=open"));
    expect(target.searchParams.get("returnTo")).toBe("/reports?status=open");
  });

  it("tells a page that wants to change something that the sign-in ended", async () => {
    const response = await visit("/reports", { method: "POST" });
    expect(response.status).toBe(401);
    // With anything more in it, Next.js keeps the words from the page.
    expect(response.headers.get("content-type")).toBe("text/plain");
    expect(await response.text()).toBe(SESSION_OVER);
  });

  it.each(["__session=garbage", "__session=a.b.c.d.e"])("treats the cookie %s as signed out", async (cookie) => {
    expect(location(await visit("/", { cookie })).pathname).toBe("/sign-in");
  });

  it("treats an access token that ran out as signed out", async () => {
    const response = await visit("/", { cookie: await signedIn({ expiresIn: -1 }) });
    expect(location(response).pathname).toBe("/sign-in");
  });

  it("opens with a session, and restarts the idle hour in a cookie scripts can't read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const cookieBefore = await signedIn();
    pass(5 * MINUTE);
    const response = await visit("/", { cookie: cookieBefore });
    expect(response.headers.get("x-middleware-next")).toBe("1");
    const cookie = sessionCookie(response)!;
    expect(cookie).toContain(`Max-Age=${HOUR};`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
  });

  it("gives the page its own headers, also while the session is renewed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const cookie = await signedIn();
    const pageHeaders = { "X-For-Page": "yes" };
    const open = async (path: string) => {
      const response = await visit(path, { cookie, pageHeaders });
      // How Next.js hands it on. It takes this one out before the browser sees the answer.
      return [response.headers.get("x-middleware-request-x-for-page"), sessionCookie(response) !== undefined];
    };
    expect(await open("/sign-in")).toEqual(["yes", false]);
    expect(await open("/")).toEqual(["yes", false]);
    pass(5 * MINUTE);
    expect(await open("/")).toEqual(["yes", true]);
  });

  it("never lasts past 12 hours, however busy", async () => {
    const response = await visit("/", { cookie: await signedIn({ age: 12 * HOUR - 60 }) });
    const maxAge = Number(/Max-Age=(\d+)/.exec(sessionCookie(response)!)![1]);
    expect(maxAge).toBeLessThanOrEqual(60);
  });
});

describe("how long a session lasts", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));

  /** A browser: it sends the cookie it has, takes a new one when there is one, and drops it when its time is over. */
  const openBrowser = async () => {
    let cookie = await signedIn();
    let endsAt = now() + HOUR;
    return async (options: { path?: string; method?: string } = {}) => {
      const { path = "/issues", method = "GET" } = options;
      const sent = now() < endsAt ? cookie : "";
      const response = await visit(path, { method, cookie: sent, headers: { origin: BASE } });
      const renewed = sessionCookie(response);
      if (renewed) {
        cookie = renewed.split(";")[0]!;
        endsAt = now() + Number(/Max-Age=(\d+)/.exec(renewed)![1]);
      }
      return { isIn: response.headers.get("x-middleware-next") === "1", isRenewed: renewed !== undefined };
    };
  };

  it.each(["GET", "POST"])("leaves the cookie alone for the first five minutes: %s", async (method) => {
    const ask = await openBrowser();
    pass(5 * MINUTE - 1);
    expect(await ask({ method })).toEqual({ isIn: true, isRenewed: false });
    pass(1);
    expect(await ask({ method })).toEqual({ isIn: true, isRenewed: true });
    expect(await ask({ method })).toEqual({ isIn: true, isRenewed: false });
  });

  it("gives someone who stops at least 55 minutes, and at most the hour", async () => {
    const ask = await openBrowser();
    pass(5 * MINUTE - 1);
    expect((await ask()).isRenewed).toBe(false);
    pass(55 * MINUTE);
    expect((await ask()).isIn).toBe(true);

    const other = await openBrowser();
    pass(HOUR);
    expect((await other()).isIn).toBe(false);
  });

  it.each([1, 4, 7, 50])(
    "keeps someone in who does something every %i minutes, until 12 hours exactly",
    async (every) => {
      const ask = await openBrowser();
      const start = now();
      while (now() + every * MINUTE < start + 12 * HOUR) {
        pass(every * MINUTE);
        expect((await ask({ method: "POST" })).isIn).toBe(true);
      }
      pass(start + 12 * HOUR - 1 - now());
      expect((await ask()).isIn).toBe(true);
      pass(1);
      expect((await ask()).isIn).toBe(false);
    },
  );

  it("renews once in the last hour, not on every request", async () => {
    const cookie = await signedIn({ age: 11 * HOUR + 1 });
    const response = await visit("/", { cookie });
    const last = sessionCookie(response)!;
    expect(last).toContain(`Max-Age=${HOUR - 1};`);
    pass(30 * MINUTE);
    expect(sessionCookie(await visit("/", { cookie: last.split(";")[0] }))).toBeUndefined();
  });

  it("refuses a cookie that a browser kept past its time", async () => {
    const cookie = await signedIn();
    // The library allows clocks to differ by 15 seconds.
    pass(HOUR + 16);
    expect(location(await visit("/", { cookie })).pathname).toBe("/sign-in");
    expect((await visit("/", { cookie, method: "POST", headers: { origin: BASE } })).status).toBe(401);
  });

  it("doesn't bring back a session that was signed out", async () => {
    const response = await visit("/auth/logout", { cookie: await signedIn() });
    const cookie = sessionCookie(response)!.split(";")[0];
    expect(cookie).toBe("__session=");
    expect(sessionCookie(await visit("/", { cookie }))).toBeUndefined();
  });
});

describe("a request that changes something", () => {
  it.each(["POST", "PUT", "PATCH", "DELETE"])("%s goes through from one of our own pages", async (method) => {
    const response = await visit("/reports", { method, cookie: await signedIn(), headers: { origin: BASE } });
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it.each([
    ["another site", { origin: "https://example.com" }],
    ["a neighboring address", { origin: "https://other.example.com" }],
    ["plain http", { origin: "http://admin.example.com" }],
    ["a page that hides where it is", { origin: "null" }],
    ["nowhere", {}],
    ["another site that names us elsewhere", { origin: "https://example.com", referer: BASE, "x-forwarded-host": "x" }],
  ])("is refused when it comes from %s", async (_name, headers) => {
    const response = await visit("/reports", { method: "POST", cookie: await signedIn(), headers });
    expect(response.status).toBe(403);
    expect(sessionCookie(response)).toBeUndefined();
  });

  it("doesn't get in the way of a link from another site to a page", async () => {
    const response = await visit("/", { cookie: await signedIn(), headers: { origin: "https://example.com" } });
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("the sign-in page", () => {
  it("opens without a session", async () => {
    expect((await visit("/sign-in")).headers.get("x-middleware-next")).toBe("1");
  });
});

describe("the address for AI agents", () => {
  it.each(["GET", "POST", "DELETE"])("lets %s through to the route, which checks a key", async (method) => {
    const response = await visit("/mcp", { method });
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(sessionCookie(response)).toBeUndefined();
  });

  it("doesn't keep a session going", async () => {
    const response = await visit("/mcp", { method: "POST", cookie: await signedIn(), headers: { origin: BASE } });
    expect(sessionCookie(response)).toBeUndefined();
  });

  it.each(["/mcp/", "/mcp/anything", "/mcpx", "/MCP", "/x/mcp", "/mcp%2Fx", "/agents"])(
    "opens nothing else: %s still needs a session",
    async (path) => {
      expect((await visit(path, { method: "POST" })).status).toBe(401);
      expect(location(await visit(path)).pathname).toBe("/sign-in");
    },
  );
});

describe("the library's other routes", () => {
  it.each([
    ["GET", "/auth/access-token"],
    ["GET", "/auth/access-token/"],
    ["GET", "/auth/profile"],
    ["POST", "/auth/passwordless/start"],
    ["POST", "/auth/passkey/get-token"],
    ["GET", "/me/v1/factors"],
    ["GET", "/my-org/details"],
  ])("%s %s doesn't exist, even with a session", async (method, path) => {
    const response = await visit(path, { method, cookie: await signedIn() });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the token route off in the library too, if the guard ever let it through", async () => {
    const request = new NextRequest(`${BASE}/auth/access-token`, { headers: { cookie: await signedIn() } });
    const response = await getAuth0().middleware(request);
    expect(await response.text()).not.toContain(TOKEN);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("signing in and out", () => {
  it("goes to Google through Auth0, asking for the API, whatever the link says", async () => {
    const response = await visit("/auth/login?connection=other&audience=other&prompt=none&scope=openid+offline_access");
    const target = location(response);
    expect(target.origin + target.pathname).toBe(discovery.authorization_endpoint);
    expect(Object.fromEntries(target.searchParams)).toMatchObject({
      audience: "https://api.example.com",
      connection: "google-oauth2",
      prompt: "select_account",
      redirect_uri: `${BASE}/auth/callback`,
      scope: "openid profile email",
    });
  });

  it("shows our own page when Auth0 can't be reached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // The library remembers a good answer, so this needs a client that hasn't had one.
    vi.resetModules();
    const { guard: freshGuard } = await import("@/lib/auth/guard");
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const response = await freshGuard(new NextRequest(`${BASE}/auth/login?returnTo=/reports`));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`${BASE}/sign-in?notice=failed&returnTo=%2Freports`);
  });

  it.each(["/auth/callback", "/auth/callback?state=unknown&code=x", "/auth/callback?error=access_denied"])(
    "sends a callback it didn't ask for, %s, back to sign in",
    async (path) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      expect((await visit(path)).headers.get("location")).toBe(`${BASE}/sign-in?notice=failed`);
    },
  );

  it("signs out here and at Auth0, and comes back to the sign-in page only", async () => {
    const response = await visit("/auth/logout?returnTo=https://example.com", { cookie: await signedIn() });
    const target = location(response);
    expect(target.origin + target.pathname).toBe(discovery.end_session_endpoint);
    expect(target.searchParams.get("post_logout_redirect_uri")).toBe(`${BASE}/sign-in`);
    expect(sessionCookie(response)).toMatch(/^__session=;.*(Max-Age=0|Expires=Thu, 01 Jan 1970)/i);
  });
});
