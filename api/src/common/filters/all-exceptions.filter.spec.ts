import {
  ArgumentsHost,
  BadRequestException,
  HttpException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { RESPONSE_TEMPLATES } from "../constants/templates.constants";
import { ApiException } from "../errors/api.exception";
import { ChangedSinceShownException } from "../errors/changed-since-shown.exception";
import { inviteTokenHash } from "../logging/redact-url";
import { RateLimitExceededException } from "../rate-limit/rate-limit.exception";
import { HttpAdapterHost } from "@nestjs/core";
import {
  BAD_REQUEST_CODE,
  CONFLICT_CODE,
  INTERNAL_ERROR_CODE,
  NOT_FOUND_CODE,
  UNPROCESSABLE_ENTITY_CODE,
} from "../errors/http.errors";
import { resolveApiErrorMessage } from "../errors/api-error-codes";
import { ALERT_EVENTS } from "../logging/alert-events.constants";
import { errorLogFieldsOf } from "../logging/error-log-fields";
import { AllExceptionsFilter, ErrorResponse } from "./all-exceptions.filter";

describe("AllExceptionsFilter", () => {
  const path = "/api/v2/users/me";

  let filter: AllExceptionsFilter;
  let reply: jest.Mock;
  let getRequestUrl: jest.Mock;
  let errorSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  let debugSpy: jest.SpyInstance;
  let host: ArgumentsHost;
  let response: object;

  beforeEach(() => {
    reply = jest.fn();
    response = {};

    getRequestUrl = jest.fn().mockReturnValue(path);
    const httpAdapterHost = {
      httpAdapter: {
        getRequestUrl,
        reply,
      },
    } as unknown as HttpAdapterHost;

    host = {
      switchToHttp: () => ({
        getRequest: () => ({ method: "POST", url: path }),
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;

    filter = new AllExceptionsFilter(httpAdapterHost);

    // Silence and observe the filter's own logs without hitting the console.
    errorSpy = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    warnSpy = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    debugSpy = jest.spyOn(Logger.prototype, "debug").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const replyArgs = (): { body: ErrorResponse; statusCode: number } => {
    const [, body, statusCode] = reply.mock.calls[0] as [unknown, ErrorResponse, number];
    return { body, statusCode };
  };

  it("fills a generic catalog code and registry message for an uncoded HttpException", () => {
    filter.catch(new NotFoundException("User not found"), host);

    const { body, statusCode } = replyArgs();
    expect(statusCode).toBe(404);
    expect(body).toEqual({
      message: resolveApiErrorMessage(NOT_FOUND_CODE),
      code: NOT_FOUND_CODE,
      meta: { timestamp: expect.any(String) as string, path },
    });
    expect(errorSpy).not.toHaveBeenCalled();
    expect(debugSpy).not.toHaveBeenCalled();
    // What the client doesn't see goes to the request's log line instead.
    expect(errorLogFieldsOf(response)).toEqual({ errorCode: NOT_FOUND_CODE, errorReason: "User not found" });
  });

  it("records a validation failure's field errors as the reason, and sends the client only BAD_REQUEST", () => {
    filter.catch(
      new BadRequestException(["title must be shorter than or equal to 100 characters", "date must be a valid date"]),
      host,
    );

    const { body, statusCode } = replyArgs();
    expect(statusCode).toBe(400);
    expect(body).toMatchObject({ code: BAD_REQUEST_CODE, message: resolveApiErrorMessage(BAD_REQUEST_CODE) });
    expect(errorLogFieldsOf(response)).toEqual({
      errorCode: BAD_REQUEST_CODE,
      errorReason: "title must be shorter than or equal to 100 characters; date must be a valid date",
    });
  });

  it.each([
    ["GET", "/api/v2/missing", "/api/v2/missing"],
    ["POST", "/api/v2/events/join", "/api/v2/events/join"],
    ...["", "/preview", "/public", "/missing"].map((suffix) => [
      "GET",
      `/api/v2/events/invites/invite-secret${suffix}`,
      `/api/v2/events/invites/sha256:${inviteTokenHash("invite-secret")}${suffix}`,
    ]),
    [
      "GET",
      "/api/v2/events/%69nvites/invite-secret/public",
      `/api/v2/events/%69nvites/sha256:${inviteTokenHash("invite-secret")}/public`,
    ],
    [
      "DELETE",
      "/api/v2/events//invites//invite-secret",
      `/api/v2/events//invites//sha256:${inviteTokenHash("invite-secret")}`,
    ],
    ["POST", "/api/v2/events/event-id/invites/VIEWER/regenerate", "/api/v2/events/event-id/invites/VIEWER/regenerate"],
  ])("protects invite tokens and query values in the reason for %s %s", (method, url, loggedUrl) => {
    const requestUrl = `${url}?token=query-secret&name=Jane`;
    getRequestUrl.mockReturnValue(requestUrl);
    const exception = new NotFoundException(`Cannot ${method} ${requestUrl}`);

    filter.catch(exception, host);

    expect(errorLogFieldsOf(response)).toEqual({
      errorCode: NOT_FOUND_CODE,
      errorReason: `Cannot ${method} ${loggedUrl}`,
    });
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(exception.message).toBe(`Cannot ${method} ${requestUrl}`);
    expect(replyArgs()).toEqual({
      statusCode: 404,
      body: {
        code: NOT_FOUND_CODE,
        message: resolveApiErrorMessage(NOT_FOUND_CODE),
        meta: { timestamp: expect.any(String) as string, path: requestUrl },
      },
    });
  });

  it.each([
    ["an organizer's name", new ApiException("ORGANIZER_BLOCKED_BY_CALLER", { organizerName: "Jane Doe" })],
    ["a taken username", new ApiException("USERNAME_TAKEN", { username: "Jane Doe" })],
    ["a reserved username", new ApiException("USERNAME_RESERVED", { username: "Jane Doe" })],
  ])("keeps %s out of the recorded reason, while the caller still gets the message", (_label, exception) => {
    filter.catch(exception, host);

    expect(replyArgs().body.message).toContain("Jane Doe");
    const recorded = errorLogFieldsOf(response);
    expect(recorded?.errorCode).toBe(exception.code);
    expect(recorded?.errorReason).toEqual(expect.any(String));
    expect(recorded?.errorReason).not.toContain("Jane Doe");
  });

  it("keeps the recorded reason to one short line", () => {
    filter.catch(new HttpException(`first line\nsecond line ${"x".repeat(600)}`, 400), host);

    expect(errorLogFieldsOf(response)?.errorReason).toBe("first line");

    filter.catch(new HttpException("y".repeat(600), 400), host);

    expect(errorLogFieldsOf(response)?.errorReason).toBe(`${"y".repeat(500)}…`);
  });

  it("protects the whole invite token before shortening a 404 reason", () => {
    const token = "x".repeat(600);
    const url = `/api/v2/events/invites/${token}`;
    getRequestUrl.mockReturnValue(url);

    filter.catch(new NotFoundException(`Cannot GET ${url}`), host);

    expect(errorLogFieldsOf(response)?.errorReason).toBe(
      `Cannot GET /api/v2/events/invites/sha256:${inviteTokenHash(token)}`,
    );
  });

  it("maps unmapped 4xx statuses to BAD_REQUEST so every response carries a code", () => {
    filter.catch(new HttpException("I'm a teapot", 418), host);

    const { body, statusCode } = replyArgs();
    expect(statusCode).toBe(418);
    expect(body).toEqual({
      message: resolveApiErrorMessage(BAD_REQUEST_CODE),
      code: BAD_REQUEST_CODE,
      meta: { timestamp: expect.any(String) as string, path },
    });
  });

  it("maps UnprocessableEntity to UNPROCESSABLE_ENTITY", () => {
    filter.catch(new UnprocessableEntityException("Onboarding is incomplete"), host);

    const { body, statusCode } = replyArgs();
    expect(statusCode).toBe(422);
    expect(body).toEqual({
      message: resolveApiErrorMessage(UNPROCESSABLE_ENTITY_CODE),
      code: UNPROCESSABLE_ENTITY_CODE,
      meta: { timestamp: expect.any(String) as string, path },
    });
  });

  it("surfaces a machine-readable code and nothing else from a coded HttpException", () => {
    filter.catch(new RateLimitExceededException(), host);

    const { body, statusCode } = replyArgs();
    expect(statusCode).toBe(429);
    expect(body).toEqual({
      message: resolveApiErrorMessage("RATE_LIMIT_EXCEEDED"),
      code: "RATE_LIMIT_EXCEEDED",
      meta: { timestamp: expect.any(String) as string, path },
    });
    expect(errorSpy).not.toHaveBeenCalled();
    expect(debugSpy).not.toHaveBeenCalled();
    expect(errorLogFieldsOf(response)).toEqual({
      errorCode: "RATE_LIMIT_EXCEEDED",
      errorReason: resolveApiErrorMessage("RATE_LIMIT_EXCEEDED"),
    });
  });

  it.each([
    ["who changed it", { at: new Date(), by: { id: "u1", name: "Maya", username: "maya" }, byCaller: false }],
    ["that nobody can say", null],
  ])("adds %s to CHANGED_SINCE_SHOWN, and keeps the name out of the logs", (_what, lastChange) => {
    filter.catch(new ChangedSinceShownException(lastChange), host);

    const { body, statusCode } = replyArgs();
    expect(statusCode).toBe(409);
    expect(body).toMatchObject({ code: "CHANGED_SINCE_SHOWN", lastChange });
    expect(JSON.stringify(errorLogFieldsOf(response))).not.toContain("Maya");
  });

  it("logs a single error and returns a sanitized 500 with INTERNAL_ERROR for an unhandled Error", () => {
    filter.catch(new Error("connection pool exhausted"), host);

    const { body, statusCode } = replyArgs();
    expect(statusCode).toBe(500);
    expect(body).toEqual({
      message: resolveApiErrorMessage(INTERNAL_ERROR_CODE),
      code: INTERNAL_ERROR_CODE,
      meta: { timestamp: expect.any(String) as string, path },
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [payload] = errorSpy.mock.calls[0] as [Record<string, unknown>];
    expect(payload).toMatchObject({ event: "request.unhandled_error" });
    expect(errorLogFieldsOf(response)).toEqual({
      errorCode: INTERNAL_ERROR_CODE,
      errorReason: "Error: connection pool exhausted",
    });
  });

  describe("an Express or body-parser error that Nest passes through", () => {
    /** Shaped like body-parser's: an `http-errors` object, exposed when it's a 4xx. */
    const httpError = (status: number, name: string, message: string) =>
      Object.assign(new Error(message), { name, status, statusCode: status, expose: status < 500 });

    it("keeps a client error's 4xx status, logs no unhandled error, and logs the request at warn", () => {
      filter.catch(httpError(413, "PayloadTooLargeError", "request entity too large"), host);

      const { body, statusCode } = replyArgs();
      expect(statusCode).toBe(413);
      expect(body).toMatchObject({ code: BAD_REQUEST_CODE, message: resolveApiErrorMessage(BAD_REQUEST_CODE) });
      expect(errorSpy).not.toHaveBeenCalled();
      // The access log never saw the request, so this line is its only record.
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        {
          event: "request.body_rejected",
          method: "POST",
          path,
          statusCode: 413,
          errorCode: BAD_REQUEST_CODE,
          errorReason: "PayloadTooLargeError: request entity too large",
        },
        "Request body rejected",
      );
      expect(errorLogFieldsOf(response)).toEqual({
        errorCode: BAD_REQUEST_CODE,
        errorReason: "PayloadTooLargeError: request entity too large",
      });
    });

    it("still treats a 5xx one as unhandled", () => {
      filter.catch(httpError(500, "InternalServerError", "stream encoding should not be set"), host);

      expect(replyArgs().statusCode).toBe(500);
      expect(errorSpy).toHaveBeenCalledTimes(1);
    });

    it("strips query strings and hashes invite tokens from request.body_rejected logs", () => {
      getRequestUrl.mockReturnValue("/api/v2/users/username-availability?username=jane_smith&name=Jane%20Smith");

      filter.catch(httpError(413, "PayloadTooLargeError", "request entity too large"), host);

      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "request.body_rejected",
          path: "/api/v2/users/username-availability",
        }),
        "Request body rejected",
      );
    });

    it("doesn't trust a status the error doesn't expose to the client", () => {
      filter.catch(Object.assign(new Error("NoSuchKey"), { status: 404 }), host);

      expect(replyArgs().statusCode).toBe(500);
      expect(errorSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("logs an uncoded 5xx HttpException at error like an unhandled throw", () => {
    const exception = new InternalServerErrorException("Plan missing");
    filter.catch(exception, host);

    const { body, statusCode } = replyArgs();
    expect(statusCode).toBe(500);
    expect(body).toEqual({
      message: resolveApiErrorMessage(INTERNAL_ERROR_CODE),
      code: INTERNAL_ERROR_CODE,
      meta: { timestamp: expect.any(String) as string, path },
    });

    expect(debugSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(
      {
        event: ALERT_EVENTS.REQUEST_UNHANDLED_ERROR,
        err: exception,
        statusCode: 500,
        path,
        message: "Plan missing",
      },
      "Uncoded 5xx HttpException",
    );
    expect(errorLogFieldsOf(response)).toEqual({ errorCode: INTERNAL_ERROR_CODE, errorReason: "Plan missing" });
  });

  it("strips query strings from uncoded 5xx HttpException logs", () => {
    getRequestUrl.mockReturnValue("/api/v2/users/username-availability?username=jane_smith&name=Jane%20Smith");

    filter.catch(new InternalServerErrorException("Key fetch failed"), host);

    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: ALERT_EVENTS.REQUEST_UNHANDLED_ERROR,
        path: "/api/v2/users/username-availability",
      }),
      "Uncoded 5xx HttpException",
    );
  });

  it("answers the status's generic code for an HttpException whose code is not in the registry, and never echoes that code", () => {
    const unregistered = "SOME_RETIRED_CODE";

    filter.catch(new HttpException({ code: unregistered, message: "Retired thing happened" }, 409), host);
    const conflict = replyArgs();
    reply.mockClear();
    filter.catch(new HttpException({ code: unregistered, message: "Retired thing happened" }, 502), host);
    const badGateway = replyArgs();

    expect(conflict.statusCode).toBe(409);
    expect(conflict.body).toMatchObject({ code: CONFLICT_CODE, message: resolveApiErrorMessage(CONFLICT_CODE) });
    expect(badGateway.statusCode).toBe(502);
    expect(badGateway.body).toMatchObject({
      code: INTERNAL_ERROR_CODE,
      message: resolveApiErrorMessage(INTERNAL_ERROR_CODE),
    });
    expect(JSON.stringify([conflict.body, badGateway.body])).not.toContain(unregistered);
    // The recorded code is the one the client got, not the one the exception carried.
    expect(errorLogFieldsOf(response)?.errorCode).toBe(INTERNAL_ERROR_CODE);
  });

  it.each(["constructor", "toString", "hasOwnProperty", "__proto__"])(
    "doesn't take the inherited name %s for a code in the registry",
    (code) => {
      filter.catch(new HttpException({ code, message: "whatever" }, 409), host);

      const { body, statusCode } = replyArgs();
      expect(statusCode).toBe(409);
      expect(body).toMatchObject({ code: CONFLICT_CODE, message: resolveApiErrorMessage(CONFLICT_CODE) });
    },
  );

  it("ignores a non-string code in an HttpException body", () => {
    // An array of one registered code reads as that code once coerced to a key, so only a type check refuses it.
    const nonStringCodes = [404, null, true, ["RATE_LIMIT_EXCEEDED"]];

    for (const code of nonStringCodes) {
      reply.mockClear();

      filter.catch(new HttpException({ code, message: "whatever" }, 409), host);

      const { body, statusCode } = replyArgs();
      expect(statusCode).toBe(409);
      expect(body).toMatchObject({ code: CONFLICT_CODE, message: resolveApiErrorMessage(CONFLICT_CODE) });
    }
  });

  it("keeps the guard's signing-key 503 as status 503 with INTERNAL_ERROR, and logs it as request.unhandled_error", () => {
    // Exactly what JwtAuthGuard throws when Auth0's signing keys have never loaded.
    const exception = new ServiceUnavailableException(
      RESPONSE_TEMPLATES.SIGNING_KEYS_UNAVAILABLE("connect ETIMEDOUT"),
      {
        cause: new Error("connect ETIMEDOUT"),
      },
    );

    filter.catch(exception, host);

    const { body, statusCode } = replyArgs();
    expect(statusCode).toBe(503);
    expect(body).toEqual({
      message: resolveApiErrorMessage(INTERNAL_ERROR_CODE),
      code: INTERNAL_ERROR_CODE,
      meta: { timestamp: expect.any(String) as string, path },
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ event: ALERT_EVENTS.REQUEST_UNHANDLED_ERROR, err: exception, statusCode: 503 }),
      "Uncoded 5xx HttpException",
    );
  });

  it("does not log a catalogued 5xx such as 503 ACCOUNT_DELETION_UNAVAILABLE as an unhandled error", () => {
    filter.catch(new ApiException("ACCOUNT_DELETION_UNAVAILABLE"), host);

    const { body, statusCode } = replyArgs();
    expect(statusCode).toBe(503);
    expect(body).toMatchObject({ code: "ACCOUNT_DELETION_UNAVAILABLE" });
    expect(errorSpy).not.toHaveBeenCalled();
    expect(errorLogFieldsOf(response)).toMatchObject({ errorCode: "ACCOUNT_DELETION_UNAVAILABLE" });
  });

  it("logs an uncoded 5xx on an invite preview with the token's hash in the path, while the client gets its own path back", () => {
    const token = "0f8c2f4e-5b1a-4c3d-9e7f-123456789abc";
    const previewPath = `/api/v2/events/invites/${token}/preview`;
    getRequestUrl.mockReturnValue(previewPath);

    filter.catch(new InternalServerErrorException("Plan missing"), host);

    const { body } = replyArgs();
    expect(body.meta.path).toBe(previewPath);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ path: `/api/v2/events/invites/sha256:${inviteTokenHash(token)}/preview` }),
      "Uncoded 5xx HttpException",
    );
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(token);
  });

  it("logs a single error and returns INTERNAL_ERROR for a non-Error throw", () => {
    filter.catch("boom", host);

    const { body, statusCode } = replyArgs();
    expect(statusCode).toBe(500);
    expect(body).toEqual({
      message: resolveApiErrorMessage(INTERNAL_ERROR_CODE),
      code: INTERNAL_ERROR_CODE,
      meta: { timestamp: expect.any(String) as string, path },
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [payload] = errorSpy.mock.calls[0] as [Record<string, unknown>];
    expect(payload).toMatchObject({ event: "request.unhandled_error", thrown: "boom" });
    expect(errorLogFieldsOf(response)).toEqual({
      errorCode: INTERNAL_ERROR_CODE,
      errorReason: "Non-Error thrown: boom",
    });
  });
});
