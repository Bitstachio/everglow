import { INestApplication, ParseUUIDPipe, Type } from "@nestjs/common";
import { readFileSync } from "fs";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { GLOBAL_RATE_LIMIT_TIER, RATE_LIMIT_TIER_NAMES } from "src/common/rate-limit/rate-limit.constants";
import { UserRateLimitGuard } from "src/common/rate-limit/rate-limit.guard";
import { PlatformModeratorGuard } from "src/moderation/platform/platform-moderator.guard";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import { createTestApp } from "./helpers/create-test-app";
import {
  DocumentedRateLimits,
  RATE_LIMITING_DOC,
  RouteEntry,
  collectRoutes,
  controllerClassesUnderSrc,
  describeRoute,
  parseDocumentedTiers,
  pathParamNames,
  registeredControllers,
} from "./helpers/route-inventory";

const PREFIX = `/${API_GLOBAL_PREFIX}`;
/** The health probe: the one route with no user and no rate limit. */
const PUBLIC_ROUTE = `GET ${PREFIX}`;
/** The uptime check's question, whether the database answers: no user, and the global limit only. */
const DATABASE_HEALTH_ROUTE = `GET ${PREFIX}/health/database`;
/** The invite web page's lookup: no user, but rate limited by address. */
const PUBLIC_INVITE_ROUTE = `GET ${PREFIX}/events/invites/:token/public`;
/** Which versions of the app still work: asked before a sign-in, and the global limit only. */
const MINIMUM_VERSIONS_ROUTE = `GET ${PREFIX}/app/minimum-versions`;
/** Every route served without JwtAuthGuard. */
const UNGUARDED_ROUTES = [PUBLIC_ROUTE, DATABASE_HEALTH_ROUTE, PUBLIC_INVITE_ROUTE, MINIMUM_VERSIONS_ROUTE];
const BEARER_SCHEME = "access-token";

const byKey = (a: string, b: string) => a.localeCompare(b);
const names = (classes: Type[]) => classes.map((type) => type.name).sort(byKey);
/** Under `/admin`, whichever controller serves it. */
const isAdmin = (route: RouteEntry) => `${route.path}/`.startsWith(`${PREFIX}/admin/`);
const guardChain = (route: RouteEntry) => [...route.classGuards, ...route.handlerGuards];

// Reads every route's guards, rate-limit tier and account-state allowances from
// the booted app's metadata and holds them to docs/rate-limiting.md and the
// auth rules. Each assertion compares a list of routes, so a failure names the
// route that broke the contract: a new handler without the JWT guard, a tier
// the doc does not list, or a doc row no handler serves.
describe("Route contract (integration)", () => {
  let app: INestApplication;
  let routes: RouteEntry[];
  let documented: DocumentedRateLimits;

  beforeAll(async () => {
    const context = await createTestApp();
    app = context.app;
    routes = collectRoutes(app);
    documented = parseDocumentedTiers(readFileSync(RATE_LIMITING_DOC, "utf8"));
  });

  afterAll(async () => {
    await app.close();
  });

  it("finds a route for every @Controller class under src, so a new controller cannot slip past the contract", () => {
    const declared = controllerClassesUnderSrc();
    const served = new Set(routes.map((route) => route.controller));

    expect(declared.length).toBeGreaterThan(0);
    expect(names(declared.filter((controller) => !served.has(controller)))).toEqual([]);
    expect(names(registeredControllers(app))).toEqual(names(declared));

    const keys = routes.map((route) => route.key);
    expect(keys.filter((key, index) => keys.indexOf(key) !== index)).toEqual([]);
  });

  it(`guards every route with JwtAuthGuard, at class or handler level, except ${UNGUARDED_ROUTES.join(" and ")}`, () => {
    const unguarded = routes.filter((route) => !guardChain(route).includes(JwtAuthGuard.name));
    const chainOf = (key: string) => guardChain(unguarded.find((route) => route.key === key)!);

    expect(unguarded.map((route) => route.key).sort(byKey)).toEqual([...UNGUARDED_ROUTES].sort(byKey));
    expect(chainOf(PUBLIC_ROUTE)).toEqual([]);
    expect(chainOf(DATABASE_HEALTH_ROUTE)).toEqual([]);
    expect(chainOf(MINIMUM_VERSIONS_ROUTE)).toEqual([]);
    expect(chainOf(PUBLIC_INVITE_ROUTE)).toEqual([UserRateLimitGuard.name]);
  });

  it("runs JwtAuthGuard first on every controller, before PlatformModeratorGuard on /admin", () => {
    const guarded = routes.filter((route) => !UNGUARDED_ROUTES.includes(route.key));
    // Nest runs class guards, then handler guards, in declaration order.
    const lead = (route: RouteEntry) =>
      isAdmin(route) ? [JwtAuthGuard.name, PlatformModeratorGuard.name] : [JwtAuthGuard.name];
    const misordered = guarded.filter((route) => {
      const chain = guardChain(route);
      const rest = chain.slice(lead(route).length);
      return (
        chain.slice(0, lead(route).length).join() !== lead(route).join() ||
        rest.includes(JwtAuthGuard.name) ||
        rest.includes(PlatformModeratorGuard.name)
      );
    });

    expect(guarded.filter(isAdmin).length).toBeGreaterThan(0);
    expect(misordered.map((route) => `${describeRoute(route)}: ${guardChain(route).join(" > ")}`)).toEqual([]);
  });

  // Without the marker an /admin route would take the phone app's tokens and
  // refuse the dashboard's; with it, any other route would refuse the app's.
  it("marks every route under /admin, and no other, @DashboardOnly()", () => {
    const wrong = routes.filter((route) => route.dashboardOnly !== isAdmin(route));

    expect(routes.filter(isAdmin).length).toBeGreaterThan(0);
    expect(wrong.map(describeRoute)).toEqual([]);
  });

  // A class-level user guard could run before the class-level JwtAuthGuard and
  // silently key by IP; `@RateLimit` is typed as a method decorator for that.
  it("never sets a rate-limit tier or UserRateLimitGuard on a controller class, only on handlers", () => {
    expect(
      routes
        .filter((route) => route.classTier !== undefined || route.classGuards.includes(UserRateLimitGuard.name))
        .map(describeRoute),
    ).toEqual([]);
    // Tier metadata without the guard is never enforced; the guard without a tier has no bucket.
    expect(
      routes
        .filter((route) => (route.tier !== undefined) !== route.handlerGuards.includes(UserRateLimitGuard.name))
        .map(describeRoute),
    ).toEqual([]);
  });

  it(`exempts only GET ${PREFIX} from rate limiting with @SkipRateLimit`, () => {
    expect(documented.exempt).toEqual([PUBLIC_ROUTE]);
    expect(routes.filter((route) => route.skip).map((route) => route.key)).toEqual(documented.exempt);
  });

  // One row per served route: the tier its handler declares against the tier
  // the doc's Tiers table lists it under (the global default when unlisted).
  it("gives each route exactly the tier docs/rate-limiting.md lists for it, and every unlisted route only the default", () => {
    const declared = Object.fromEntries(routes.map((route) => [route.key, route.tier ?? GLOBAL_RATE_LIMIT_TIER]));
    const expected = Object.fromEntries(
      routes.map((route) => [route.key, documented.tiers.get(route.key) ?? GLOBAL_RATE_LIMIT_TIER]),
    );

    expect(documented.tierNames).toEqual(RATE_LIMIT_TIER_NAMES);
    expect(documented.tiers.size).toBeGreaterThan(0);
    expect(declared).toEqual(expected);
  });

  it("lists no route in docs/rate-limiting.md that the app does not serve", () => {
    const served = new Set(routes.map((route) => route.key));
    const listed = [...documented.tiers.keys(), ...documented.exempt];

    expect(listed.filter((key) => !served.has(key))).toEqual([]);
  });

  it("lets a suspended account through only GET /users/me, GET /users/me/deletion-preview, DELETE /users/me, PUT /users/me/devices and DELETE /users/me/devices/:deviceId", () => {
    expect(routes.filter((route) => route.allowSuspended).map((route) => route.key)).toEqual(
      [
        `GET ${PREFIX}/users/me`,
        `GET ${PREFIX}/users/me/deletion-preview`,
        `DELETE ${PREFIX}/users/me`,
        `PUT ${PREFIX}/users/me/devices`,
        `DELETE ${PREFIX}/users/me/devices/:deviceId`,
      ].sort(byKey),
    );
  });

  it("lets an account being deleted through DELETE /users/me only, across every controller", () => {
    expect(routes.filter((route) => route.allowDeletionInProgress).map((route) => route.key)).toEqual([
      `DELETE ${PREFIX}/users/me`,
    ]);
  });

  it("parses every path parameter named …Id with ParseUUIDPipe", () => {
    const idParams = routes.flatMap((route) =>
      pathParamNames(route.path)
        .filter((name) => name.endsWith("Id"))
        .map((name) => ({ route, name, binding: route.params.find((param) => param.name === name) })),
    );
    const parsesUuid = (pipes: unknown[]) =>
      pipes.some((pipe) => pipe === ParseUUIDPipe || pipe instanceof ParseUUIDPipe);

    expect(idParams.length).toBeGreaterThan(0);
    expect(
      idParams
        .filter(({ binding }) => !binding || !parsesUuid(binding.pipes))
        .map(({ route, name }) => `${describeRoute(route)} :${name}`),
    ).toEqual([]);
  });

  it(`documents bearer auth (ApiBearerAuth "${BEARER_SCHEME}") on every guarded controller and on no unguarded one`, () => {
    const security = (route: RouteEntry) => [...new Set([...route.classSecurity, ...route.handlerSecurity])];
    const [guarded, unguarded] = [true, false].map((wantsGuard) =>
      routes.filter((route) => guardChain(route).includes(JwtAuthGuard.name) === wantsGuard),
    );

    expect(guarded.filter((route) => security(route).join() !== BEARER_SCHEME).map(describeRoute)).toEqual([]);
    expect(unguarded.filter((route) => security(route).length > 0).map(describeRoute)).toEqual([]);
  });
});
