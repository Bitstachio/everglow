import { randomUUID } from "crypto";
import type { IncomingMessage, ServerResponse } from "http";
import type { ConfigService } from "@nestjs/config";
import type { Params } from "nestjs-pino";
import { errorLogFieldsOf } from "./error-log-fields";
import { redactUrl } from "./redact-url";
import { sanitizeError } from "./sanitize-error";

/**
 * Centralized nestjs-pino configuration: the single "shared logging facade"
 * every layer logs through. Wiring redaction, correlation IDs, and level
 * policy here (rather than at each call site) is what makes our logging safe
 * and consistent by default. See docs/logging-conventions.md.
 */

const REQUEST_ID_HEADER = "x-request-id";
const CORRELATION_ID_HEADER = "x-correlation-id";

/**
 * Routes that are too chatty to log per-request. Health checks and metrics
 * scrapes run on a tight interval and add only noise to the ingress stream.
 * `/api/v2` is the load balancer's health check (AppController under the
 * global prefix; `healthcheck` in copilot/api/manifest.yml), and
 * `/api/v2/health/database` the uptime check's: DatabaseHealthService logs when
 * its answer changes.
 */
const SILENCED_ROUTES = new Set([
  "/api/v2",
  "/api/v2/health/database",
  "/health",
  "/api/health",
  "/metrics",
  "/api/metrics",
]);

/** The path without its query string: a query can carry a person's name (username availability). */
const pathOf = (url: string): string => url.split("?", 1)[0];

/**
 * Fields that must NEVER reach the log stream in cleartext. Redaction is
 * enforced once, here, so no individual log call can leak secrets or PII
 * regardless of which layer emits it. Keys are matched both at the top level
 * and one level deep (`*.key`) to catch nested payloads.
 */
const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  "password",
  "*.password",
  "token",
  "*.token",
  "accessToken",
  "*.accessToken",
  "refreshToken",
  "*.refreshToken",
  "secret",
  "*.secret",
  "apiKey",
  "*.apiKey",
  // PII safety net: we log opaque IDs, never contact details.
  "email",
  "*.email",
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const firstHeader = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

export const buildLoggerConfig = (config: ConfigService): Params => {
  const nodeEnv = config.get<string>("NODE_ENV") ?? "development";
  const isProduction = nodeEnv === "production";
  const isTest = nodeEnv === "test";
  const explicitLogLevel = config.get<string>("LOG_LEVEL");
  const level = explicitLogLevel ?? (isTest ? "silent" : isProduction ? "info" : "debug");
  const enableHttpAccessLogs = !(isTest && !explicitLogLevel);

  return {
    pinoHttp: {
      level,
      // Static context stamped on every line, so an operator can tell which
      // service and environment emitted an event without guessing. APP_ENV, not
      // NODE_ENV: staging runs with NODE_ENV=production too.
      base: { service: "everglow-api", env: config.get<string>("APP_ENV") ?? "development" },
      // Honour an upstream correlation id when present (so a request keeps the
      // same id across services); otherwise mint one. The id is reflected back
      // on the response and auto-attached to every log within the request.
      // Only a UUID is honoured: the header is the client's to set, and
      // anything else (a forged id, a megabyte, a line break) is replaced.
      genReqId: (req: IncomingMessage, res: ServerResponse): string => {
        const incoming = [REQUEST_ID_HEADER, CORRELATION_ID_HEADER]
          .map((header) => firstHeader(req.headers[header]))
          .find((value) => value !== undefined && UUID.test(value));
        const id = incoming ?? randomUUID();
        res.setHeader(REQUEST_ID_HEADER, id);
        return id;
      },
      redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
      // Lean ingress bookends: route + status only, never the full header bag,
      // query string, or body. An invite token in the path is replaced by its hash.
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: redactUrl(req.url),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
        // Every `err` field, from any layer, goes through here.
        err: sanitizeError,
      },
      // Severity is driven by outcome, not by where the log was written:
      // 5xx/throw => error, 4xx => warn (expected client errors), else info.
      // Stated explicitly rather than relying on pino-http's matching default
      // so this policy is owned here, survives library upgrades, and stays in
      // lockstep with docs/logging-conventions.md.
      customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) => {
        if (err || res.statusCode >= 500) return "error";
        if (res.statusCode >= 400) return "warn";
        return "info";
      },
      // A failed request's completion line also says which code the client got
      // and why (`errorCode`, `errorReason`), as recorded by AllExceptionsFilter.
      // pino-http reads this again when the response finishes, after the filter.
      customProps: (_req: IncomingMessage, res: ServerResponse) => errorLogFieldsOf(res) ?? {},
      autoLogging: enableHttpAccessLogs
        ? {
            ignore: (req: IncomingMessage) => SILENCED_ROUTES.has(pathOf(req.url ?? "")),
          }
        : false,
      // Human-friendly, colorized output for local dev; raw JSON in production
      // so log aggregators can index it. Tests default to silent with no
      // transport (avoids async pino-pretty flush after Jest's summary).
      ...(isProduction || (isTest && !explicitLogLevel)
        ? {}
        : {
            transport: {
              target: "pino-pretty",
              options: {
                singleLine: true,
                colorize: true,
                translateTime: "SYS:standard",
                ignore: "pid,hostname",
              },
            },
          }),
    },
  };
};
