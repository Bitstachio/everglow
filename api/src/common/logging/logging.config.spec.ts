import { createServer, type IncomingMessage, type ServerResponse } from "http";
import { Writable } from "stream";
import type { ConfigService } from "@nestjs/config";
import { Management, ManagementError, ManagementTimeoutError } from "auth0";
import { pinoHttp, type Options } from "pino-http";
import request from "supertest";
import { recordErrorLogFields } from "./error-log-fields";
import { buildLoggerConfig } from "./logging.config";
import { inviteTokenHash } from "./redact-url";
import { hashProviderSub } from "../../users/deleted-provider-sub";

type LogLine = Record<string, unknown> & { level: number; res?: { statusCode: number } };

// pino's numeric levels.
const WARN = 40;
const ERROR = 50;

const configWith = (values: Record<string, string>): ConfigService =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

/**
 * Runs one request through pino-http built from our production config (JSON,
 * level info, no pretty transport) and returns the lines it logged.
 */
const logLinesFor = async (respond: Respond, shape?: RequestShape): Promise<LogLine[]> =>
  (await completedRequest(respond, shape)).lines;

type RequestShape = { path?: string; headers?: Record<string, string> };

/** The request is passed second: `req.log` is the request logger a service's own lines go through. */
type Respond = (res: ServerResponse, req: IncomingMessage) => void;

/** The lines logged for one request, and the request id the response carried. */
const completedRequest = async (
  respond: Respond,
  { path = "/api/v2/events/66666666-6666-6666-6666-666666666666", headers = {} }: RequestShape = {},
): Promise<{ lines: LogLine[]; responseRequestId: unknown }> => {
  const lines: LogLine[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(JSON.parse(chunk.toString()) as LogLine);
      done();
    },
  });
  const { pinoHttp: options } = buildLoggerConfig(configWith({ NODE_ENV: "production" }));
  const middleware = pinoHttp(options as Options, stream);
  const server = createServer((req, res) => {
    middleware(req, res);
    respond(res, req);
  });

  // On 127.0.0.1, where supertest calls it: on all interfaces, macOS may share the port with another program.
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const response = await request(server).get(path).set(headers);
  // The completion line is written when the response finishes.
  await new Promise((resolve) => setImmediate(resolve));
  server.close();
  return { lines, responseRequestId: response.headers["x-request-id"] };
};

const logError = (err: Error, fields: Record<string, unknown> = {}, message = "auth0 getUser failed"): LogLine[] => {
  const lines: LogLine[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(JSON.parse(chunk.toString()) as LogLine);
      done();
    },
  });
  const { pinoHttp: options } = buildLoggerConfig(configWith({ NODE_ENV: "production" }));
  pinoHttp(options as Options, stream).logger.error({ err, ...fields }, message);
  return lines;
};

const ok = (res: ServerResponse) => {
  res.statusCode = 200;
  res.end();
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe("buildLoggerConfig", () => {
  describe("a request's completion line", () => {
    it("carries the code and reason AllExceptionsFilter recorded, at warn for a 4xx", async () => {
      const lines = await logLinesFor((res) => {
        recordErrorLogFields(res, { errorCode: "ORGANIZER_ONLY", errorReason: "Only organizers can update Event" });
        res.statusCode = 403;
        res.end();
      });

      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        level: WARN,
        msg: "request completed",
        res: { statusCode: 403 },
        errorCode: "ORGANIZER_ONLY",
        errorReason: "Only organizers can update Event",
      });
    });

    it("carries them at error for a 5xx", async () => {
      const lines = await logLinesFor((res) => {
        recordErrorLogFields(res, { errorCode: "INTERNAL_ERROR", errorReason: "Plan f000 not found" });
        res.statusCode = 500;
        res.end();
      });

      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        level: ERROR,
        res: { statusCode: 500 },
        errorCode: "INTERNAL_ERROR",
        errorReason: "Plan f000 not found",
      });
    });

    it("has no error fields when the request succeeded", async () => {
      const lines = await logLinesFor((res) => {
        res.statusCode = 200;
        res.end();
      });

      expect(lines).toHaveLength(1);
      expect(lines[0]).not.toHaveProperty("errorCode");
      expect(lines[0]).not.toHaveProperty("errorReason");
    });

    it("names an invite preview by the token's hash, never the token", async () => {
      const token = "0f8c2f4e-5b1a-4c3d-9e7f-123456789abc";

      const lines = await logLinesFor(ok, { path: `/api/v2/events/invites/${token}/preview?ref=share` });

      // The query string is dropped too (see the username availability test below).
      expect(lines[0]).toMatchObject({
        req: { url: `/api/v2/events/invites/sha256:${inviteTokenHash(token)}/preview` },
      });
      expect(JSON.stringify(lines)).not.toContain(token);
    });

    it("never writes a request's Authorization or Cookie header on the completion line", async () => {
      const lines = await logLinesFor(ok, {
        headers: { authorization: "Bearer eyJ.signed.token", cookie: "session=cookie-secret" },
      });

      expect(lines).toHaveLength(1);
      expect(lines[0].req).not.toHaveProperty("headers");
      expect(JSON.stringify(lines)).not.toContain("eyJ.signed.token");
      expect(JSON.stringify(lines)).not.toContain("cookie-secret");
    });

    it("writes the completion line's url without its query string, so a name sent to username availability is never logged", async () => {
      const lines = await logLinesFor(ok, {
        path: "/api/v2/users/username-availability?username=jane_smith&name=Jane%20Smith",
      });

      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ req: { url: "/api/v2/users/username-availability" } });
      expect(JSON.stringify(lines)).not.toContain("Jane");
    });

    it.each([
      ["load balancer's health check", "/api/v2"],
      ["uptime check", "/api/v2/health/database"],
    ])("writes no completion line for the %s at GET %s", async (_caller, path) => {
      const lines = await logLinesFor(ok, { path });

      expect(lines).toHaveLength(0);
    });
  });

  describe("redaction of a service's own log lines", () => {
    const SECRET = "leaked-value";
    const SENSITIVE_KEYS = ["password", "token", "accessToken", "refreshToken", "secret", "apiKey", "email"];

    it("censors password, token, accessToken, refreshToken, secret, apiKey and email at the top level and one level deep", async () => {
      const payload = Object.fromEntries(SENSITIVE_KEYS.map((key) => [key, `${SECRET}-${key}`]));

      const lines = await logLinesFor((res, req) => {
        req.log.info({ ...payload, nested: payload, kept: "visible" }, "service payload");
        ok(res);
      });

      const line = lines.find((entry) => entry.msg === "service payload");
      expect(line).toBeDefined();
      for (const key of SENSITIVE_KEYS) {
        expect(line).toHaveProperty(key, "[REDACTED]");
        expect(line?.nested).toHaveProperty(key, "[REDACTED]");
      }
      expect(line).toMatchObject({ kept: "visible" });
      expect(JSON.stringify(lines)).not.toContain(SECRET);
    });
  });

  // The shape Prisma gives the message; test/db/prisma-errors.db.spec.ts checks the real one.
  it("drops the query, and the values in it, from an error Prisma made about one", async () => {
    class PrismaClientValidationError extends Error {}
    const refused = new PrismaClientValidationError(
      "\nInvalid `prisma.user.update()` invocation:\n\n" +
        '{\n  data: {\n    name: "Jane Doe",\n    username: 5\n  }\n}\n\n' +
        "Argument `username`: Invalid value provided. Expected String, provided Int.",
    );

    const lines = await logLinesFor((res, req) => {
      req.log.error({ err: refused }, "Unhandled exception");
      ok(res);
    });

    expect(JSON.stringify(lines)).not.toContain("Jane Doe");
    expect(lines[0].err).toMatchObject({
      type: "PrismaClientValidationError",
      message:
        "Invalid `prisma.user.update()` invocation: " +
        "Argument `username`: Invalid value provided. Expected String, provided Int.",
      stack: expect.stringContaining("logging.config.spec.ts") as string,
    });
  });

  describe("Auth0 management errors", () => {
    const subject = "auth0|logging-test-subject";
    const url = `https://tenant.example/api/v2/users/${encodeURIComponent(subject)}`;
    const token = "logging-test-token";
    const header = "logging-test-cookie";
    const body = {
      statusCode: 403,
      error: "Forbidden",
      message: "Insufficient scope, expected read:users",
      errorCode: "insufficient_scope",
      user_id: subject,
      access_token: token,
      request: { url, headers: { cookie: header } },
    };
    const rawResponse = {
      url,
      headers: new Headers({ "set-cookie": header, authorization: `Bearer ${token}` }),
      status: 403,
      statusText: "Forbidden",
      redirected: false,
      type: "basic" as const,
    };

    it.each([
      ["getUser", () => new ManagementError({ statusCode: 403, body, rawResponse })],
      ["deleteUser", () => new Management.ForbiddenError(body, rawResponse)],
    ])("keeps the reason for %s without the SDK's response payload", (operation, makeError) => {
      const refused = makeError();
      const message = refused.message;
      const lines = logError(refused, { providerSubHash: hashProviderSub(subject) }, `auth0 ${operation} failed`);

      expect(lines[0]).toMatchObject({ providerSubHash: hashProviderSub(subject), msg: `auth0 ${operation} failed` });
      expect(lines[0].err).toEqual({
        stack: expect.stringContaining("logging.config.spec.ts") as string,
        type: refused.constructor.name,
        statusCode: 403,
        message: body.message,
        error: "Forbidden",
        errorCode: "insufficient_scope",
      });
      for (const value of [subject, encodeURIComponent(subject), url, token, header]) {
        expect(JSON.stringify(lines)).not.toContain(value);
      }
      expect(refused.message).toBe(message);
      expect(refused.body).toBe(body);
      expect(refused.rawResponse).toBe(rawResponse);
    });

    it("drops cause text while keeping the stack frames", () => {
      const cause = new Error(`Request ${url} failed: Bearer ${token}`, { cause: new Error(header) });
      const refused = new ManagementError({ statusCode: 403, body, rawResponse, cause });
      const lines = logError(refused);

      expect(lines[0].err).toEqual({
        type: "ManagementError",
        statusCode: 403,
        message: body.message,
        error: "Forbidden",
        errorCode: "insufficient_scope",
        stack: expect.stringContaining("logging.config.spec.ts") as string,
      });
      for (const value of [subject, encodeURIComponent(subject), url, token, header]) {
        expect(JSON.stringify(lines)).not.toContain(value);
      }
    });

    it.each([
      [
        "failed fetch",
        new ManagementError({
          message: "fetch failed",
          cause: new TypeError("fetch failed", {
            cause: Object.assign(new Error(`connect ECONNREFUSED ${url}`), { code: "ECONNREFUSED" }),
          }),
        }),
        "ECONNREFUSED",
      ],
      ["SDK timer", new ManagementError({ message: JSON.stringify("timeout"), cause: "timeout" }), "timeout"],
      [
        "SDK timeout error",
        new ManagementTimeoutError(`Timeout exceeded when calling GET ${url}.`, {
          cause: new DOMException(`Aborted ${subject}`, "AbortError"),
        }),
        "timeout",
      ],
    ])("keeps only the transport reason for a %s", (_case, refused, message) => {
      const lines = logError(refused);

      expect(lines[0].err).toEqual({
        type: refused.constructor.name,
        message,
        stack: expect.stringContaining("logging.config.spec.ts") as string,
      });
      for (const value of [subject, encodeURIComponent(subject), url, "fetch failed", "Timeout exceeded", "Aborted"]) {
        expect(JSON.stringify(lines)).not.toContain(value);
      }
    });

    it("uses only the status line when the body has no message", () => {
      const refused = new ManagementError({
        statusCode: 502,
        message: `Request ${url} failed`,
        body: { user_id: subject, access_token: token },
        rawResponse,
      });
      const lines = logError(refused);

      expect(lines[0].err).toEqual({
        type: "ManagementError",
        statusCode: 502,
        message: "Status code: 502",
        stack: expect.stringContaining("logging.config.spec.ts") as string,
      });
      for (const value of [subject, encodeURIComponent(subject), url, token, header, "Body:"]) {
        expect(JSON.stringify(lines)).not.toContain(value);
      }
    });
  });

  it("leaves every other error as it is", async () => {
    const lines = await logLinesFor((res, req) => {
      req.log.error({ err: new TypeError("one\n\ntwo\n\nthree") }, "Unhandled exception");
      ok(res);
    });

    expect(lines[0].err).toMatchObject({ type: "TypeError", message: "one\n\ntwo\n\nthree" });
  });

  it("names the deployment by APP_ENV: staging runs with NODE_ENV=production too", () => {
    const envOf = (values: Record<string, string>) => buildLoggerConfig(configWith(values)).pinoHttp;

    expect(envOf({ NODE_ENV: "production", APP_ENV: "staging" })).toMatchObject({ base: { env: "staging" } });
    expect(envOf({ NODE_ENV: "production", APP_ENV: "production" })).toMatchObject({ base: { env: "production" } });
    expect(envOf({})).toMatchObject({ base: { env: "development" } });
  });

  describe("the request id", () => {
    const upstreamId = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

    it("keeps an upstream x-request-id that is a UUID, and echoes it", async () => {
      const { lines, responseRequestId } = await completedRequest(ok, { headers: { "x-request-id": upstreamId } });

      expect(lines[0]).toMatchObject({ req: { id: upstreamId } });
      expect(responseRequestId).toBe(upstreamId);
    });

    it("keeps an x-correlation-id that is a UUID", async () => {
      const { lines } = await completedRequest(ok, { headers: { "x-correlation-id": upstreamId } });

      expect(lines[0]).toMatchObject({ req: { id: upstreamId } });
    });

    it.each([
      ["a forged string", "admin-audit-0001"],
      ["a very long value", "a".repeat(4096)],
      ["a UUID with more around it", `${upstreamId} or 1=1`],
    ])("replaces %s with a fresh UUID, and echoes that", async (_case, value) => {
      const { lines, responseRequestId } = await completedRequest(ok, { headers: { "x-request-id": value } });
      const id = (lines[0].req as { id: string }).id;

      expect(id).toMatch(UUID);
      expect(id).not.toBe(value);
      expect(responseRequestId).toBe(id);
    });

    it("mints one when no header is sent", async () => {
      const { lines } = await completedRequest(ok);

      expect((lines[0].req as { id: string }).id).toMatch(UUID);
    });
  });
});
