import { INestApplication, RequestMethod, Type } from "@nestjs/common";
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from "@nestjs/common/constants";
import { RouteParamtypes } from "@nestjs/common/enums/route-paramtypes.enum";
import { MetadataScanner, ModulesContainer } from "@nestjs/core";
import { readdirSync } from "fs";
import { join, resolve } from "path";
import { ALLOW_DELETION_IN_PROGRESS_KEY, ALLOW_SUSPENDED_KEY } from "src/auth/allow-suspended.decorator";
import { DASHBOARD_ONLY_KEY } from "src/auth/dashboard-only.decorator";
import { RATE_LIMIT_SKIP_METADATA, RATE_LIMIT_TIER_METADATA } from "src/common/rate-limit/rate-limit.constants";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";

const SRC_DIR = resolve(__dirname, "../../../src");
export const RATE_LIMITING_DOC = resolve(__dirname, "../../../../docs/rate-limiting.md");

const GLOBAL_PREFIX_PATH = `/${API_GLOBAL_PREFIX}`;

/** Metadata key ApiBearerAuth writes. @nestjs/swagger does not export it. */
const SWAGGER_SECURITY_METADATA = "swagger/apiSecurity";

/** A `@Param("name", ...pipes)` binding on a handler. */
export type RouteParam = { name: string; pipes: unknown[] };

/** What one served route declares through Nest metadata. `key` is how the suite names it: `"POST /api/v2/events/join"`. */
export type RouteEntry = {
  key: string;
  method: string;
  path: string;
  controller: Type;
  /** `Controller.handler`, for failure messages. */
  handler: string;
  classGuards: string[];
  handlerGuards: string[];
  classTier: unknown;
  tier: unknown;
  /** Handler value, falling back to the class, as the rate-limit guard and the swagger documenter read it. */
  skip: boolean;
  /** Handler value, falling back to the class, as `JwtAuthGuard` reads it. */
  allowSuspended: boolean;
  allowDeletionInProgress: boolean;
  /** The same, for whose tokens the route takes: the dashboard's, or the phone app's. */
  dashboardOnly: boolean;
  params: RouteParam[];
  /** Swagger security requirement names, class and handler. */
  classSecurity: string[];
  handlerSecurity: string[];
};

/** `"POST /api/v2/events/join (EventsController.join)"`: what an assertion lists so a failure names the route. */
export const describeRoute = (route: RouteEntry): string => `${route.key} (${route.handler})`;

const guardName = (guard: unknown): string =>
  typeof guard === "function" ? guard.name : (guard as object).constructor.name;

const guardNames = (target: object): string[] =>
  ((Reflect.getMetadata(GUARDS_METADATA, target) as unknown[] | undefined) ?? []).map(guardName);

const securityNames = (target: object): string[] =>
  ((Reflect.getMetadata(SWAGGER_SECURITY_METADATA, target) as Record<string, unknown>[] | undefined) ?? []).flatMap(
    (requirement) => Object.keys(requirement),
  );

const asList = (value: string | string[] | undefined): string[] =>
  value === undefined ? ["/"] : Array.isArray(value) ? value : [value];

const joinPath = (...segments: string[]): string =>
  "/" +
  segments
    .flatMap((segment) => segment.split("/"))
    .filter(Boolean)
    .join("/");

const flag = (key: string, handler: object, controller: Type): boolean => {
  const own = Reflect.getMetadata(key, handler) as boolean | undefined;
  return (own ?? (Reflect.getMetadata(key, controller) as boolean | undefined)) === true;
};

type RouteArg = { index: number; data?: unknown; pipes?: unknown[] };

const pathParams = (controller: Type, methodName: string): RouteParam[] => {
  const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, methodName) ?? {}) as Record<string, RouteArg>;
  return Object.entries(args)
    .filter(([key, arg]) => key.split(":")[0] === String(RouteParamtypes.PARAM) && typeof arg.data === "string")
    .map(([, arg]) => ({ name: arg.data as string, pipes: arg.pipes ?? [] }));
};

/** The controller classes the booted app registered, once each. */
export const registeredControllers = (app: INestApplication): Type[] => {
  const controllers = new Set<Type>();
  for (const moduleRef of app.get(ModulesContainer).values()) {
    for (const wrapper of moduleRef.controllers.values()) {
      if (wrapper.metatype) controllers.add(wrapper.metatype as Type);
    }
  }
  return [...controllers];
};

/**
 * Every route the booted app serves, read from the controller metadata. Guards
 * are read from `GUARDS_METADATA`, not from instances: `overrideGuard` swaps
 * the `JwtAuthGuard` instance only, so the metadata still names the class.
 */
export const collectRoutes = (app: INestApplication): RouteEntry[] => {
  const scanner = new MetadataScanner();
  return registeredControllers(app)
    .flatMap((controller) => {
      const prototype = controller.prototype as Record<string, object>;
      return scanner.getAllMethodNames(prototype).flatMap((methodName) => {
        const handler = prototype[methodName];
        const handlerPath = Reflect.getMetadata(PATH_METADATA, handler) as string | string[] | undefined;
        const requestMethod = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (handlerPath === undefined || requestMethod === undefined) return [];

        const method = RequestMethod[requestMethod];
        const controllerPaths = asList(Reflect.getMetadata(PATH_METADATA, controller) as string | string[]);
        return controllerPaths.flatMap((controllerPath) =>
          asList(handlerPath).map((ownPath): RouteEntry => {
            const path = joinPath(GLOBAL_PREFIX_PATH, controllerPath, ownPath);
            return {
              key: `${method} ${path}`,
              method,
              path,
              controller,
              handler: `${controller.name}.${methodName}`,
              classGuards: guardNames(controller),
              handlerGuards: guardNames(handler),
              classTier: Reflect.getMetadata(RATE_LIMIT_TIER_METADATA, controller),
              tier: Reflect.getMetadata(RATE_LIMIT_TIER_METADATA, handler),
              skip: flag(RATE_LIMIT_SKIP_METADATA, handler, controller),
              allowSuspended: flag(ALLOW_SUSPENDED_KEY, handler, controller),
              allowDeletionInProgress: flag(ALLOW_DELETION_IN_PROGRESS_KEY, handler, controller),
              dashboardOnly: flag(DASHBOARD_ONLY_KEY, handler, controller),
              params: pathParams(controller, methodName),
              classSecurity: securityNames(controller),
              handlerSecurity: securityNames(handler),
            };
          }),
        );
      });
    })
    .sort((a, b) => a.key.localeCompare(b.key));
};

/** The `:name` segments of a route path. */
export const pathParamNames = (path: string): string[] =>
  path
    .split("/")
    .filter((segment) => segment.startsWith(":"))
    .map((segment) => segment.slice(1));

/**
 * Every exported `@Controller` class declared in `src/**\/*.controller.ts`,
 * found from the files rather than the app, so a controller no module mounts
 * still shows up.
 */
export const controllerClassesUnderSrc = (): Type[] =>
  readdirSync(SRC_DIR, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".controller.ts"))
    .sort()
    .flatMap((file) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const exported = require(join(SRC_DIR, file)) as Record<string, unknown>;
      return Object.values(exported).filter(
        (value): value is Type => typeof value === "function" && Reflect.hasMetadata(PATH_METADATA, value),
      );
    });

export type DocumentedRateLimits = {
  /** `"METHOD /api/v2/path"` → tier, for every route a non-default tier row lists. */
  tiers: Map<string, string>;
  /** Routes the `default` row names: the ones exempt from every limit. */
  exempt: string[];
  /** Tier names in the order the table lists them. */
  tierNames: string[];
};

const DOCUMENTED_ROUTE = /^(GET|POST|PUT|PATCH|DELETE) (\/\S*)$/;

const withGlobalPrefix = (path: string): string =>
  path === GLOBAL_PREFIX_PATH || path.startsWith(`${GLOBAL_PREFIX_PATH}/`) ? path : joinPath(GLOBAL_PREFIX_PATH, path);

/**
 * Reads the Tiers table of docs/rate-limiting.md. Each row is
 * `| \`tier\` | default | keyed by | spans | applied to |`; the backticked
 * `METHOD /path` entries of the last cell are the routes on that tier, written
 * relative to the global prefix. On the `default` row (which covers every route
 * by itself) they are the exemptions.
 */
export const parseDocumentedTiers = (markdown: string): DocumentedRateLimits => {
  const section = markdown.split(/^## /m).find((part) => part.startsWith("Tiers\n"));
  if (!section) throw new Error("docs/rate-limiting.md has no '## Tiers' section");

  const documented: DocumentedRateLimits = { tiers: new Map(), exempt: [], tierNames: [] };
  const rows = section.split("\n").filter((line) => /^\|\s*`[^`]+`\s*\|/.test(line));
  for (const row of rows) {
    const cells = row.split("|").slice(1, -1);
    const tier = /`([^`]+)`/.exec(cells[0])![1];
    documented.tierNames.push(tier);
    const routes = [...cells[cells.length - 1].matchAll(/`([^`]+)`/g)]
      .map(([, entry]) => DOCUMENTED_ROUTE.exec(entry))
      .filter((match): match is RegExpExecArray => match !== null)
      .map(([, method, path]) => `${method} ${withGlobalPrefix(path)}`);

    for (const route of routes) {
      if (tier === "default") {
        documented.exempt.push(route);
        continue;
      }
      const listed = documented.tiers.get(route);
      if (listed) throw new Error(`docs/rate-limiting.md lists ${route} under both '${listed}' and '${tier}'`);
      documented.tiers.set(route, tier);
    }
  }
  if (rows.length === 0) throw new Error("docs/rate-limiting.md has no rows in its Tiers table");
  return documented;
};
