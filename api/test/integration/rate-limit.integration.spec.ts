import { INestApplication } from "@nestjs/common";
import { Server } from "http";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
import rateLimitConfig, { RateLimitConfig } from "src/config/rate-limit.config";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { TEST_OTHER_ACCESS_TOKEN, TEST_SUSPENDED_ACCESS_TOKEN, authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { TEST_EVENT_ID } from "./helpers/events.fixtures";
import { TEST_REPORT_ID } from "./helpers/moderation.fixtures";
import { TEST_PHOTO_ID } from "./helpers/photos.fixtures";
import { TEST_ACCESS_TOKEN, buildUserWithDetails } from "./helpers/users.fixtures";

const ROOT_PATH = `/${API_GLOBAL_PREFIX}`;
const JOIN_PATH = `/${API_GLOBAL_PREFIX}/events/join`;
const PREVIEW_PATH = `/${API_GLOBAL_PREFIX}/events/invites/guessed-token/preview`;
const ME_PATH = `/${API_GLOBAL_PREFIX}/users/me`;
const ONBOARDING_PATH = `/${API_GLOBAL_PREFIX}/users/me/onboarding`;
const UPLOAD_URLS_PATH = `/${API_GLOBAL_PREFIX}/events/${TEST_EVENT_ID}/photos/upload-urls`;
const CONFIRM_PATH = `/${API_GLOBAL_PREFIX}/events/${TEST_EVENT_ID}/photos/confirm`;

const SENSITIVE_LIMIT = 2;
const DEFAULT_LIMIT = 5;
const TTL_SECONDS = 60;

const buildConfig = (overrides: Partial<RateLimitConfig> = {}): RateLimitConfig => ({
  enabled: true,
  trustProxy: false,
  tiers: {
    default: { limit: DEFAULT_LIMIT, ttlSeconds: TTL_SECONDS },
    sensitive: { limit: SENSITIVE_LIMIT, ttlSeconds: TTL_SECONDS },
    uploads: { limit: SENSITIVE_LIMIT, ttlSeconds: TTL_SECONDS },
    lookup: { limit: SENSITIVE_LIMIT, ttlSeconds: TTL_SECONDS },
  },
  ...overrides,
});

type ErrorBody = { message?: string; code?: string; meta: { timestamp: string; path: string } };

// The suite-wide setup file switches rate limiting off; these tests switch it
// back on with small limits by overriding the config provider, which is also
// what proves that guards, module, and trust-proxy wiring all read one config.
describe("Rate limiting (integration)", () => {
  let app: INestApplication;
  let httpServer: Server;

  const boot = async (config: RateLimitConfig = buildConfig()) => {
    ({ app } = await createTestApp((builder) => builder.overrideProvider(rateLimitConfig.KEY).useValue(config)));
    httpServer = app.getHttpServer() as Server;
  };

  // Outcomes other than 429 depend on unstubbed Prisma mocks and are not the
  // point: a request is either counted and let through, or rejected.
  const join = (token?: string) =>
    request(httpServer).post(JOIN_PATH).set(authHeader(token)).send({
      invitationUrl: "guessed-token",
    });

  const exhaust = async (send: () => request.Test, limit: number) => {
    for (let i = 0; i < limit; i++) {
      const response = await send();
      expect(response.status).not.toBe(429);
    }
  };

  afterEach(async () => {
    await app.close();
  });

  it("returns 429 in the error envelope with Retry-After once a tier's limit is spent", async () => {
    await boot();
    await exhaust(() => join(), SENSITIVE_LIMIT);

    const response = await join().expect(429);

    const body = response.body as ErrorBody;
    expect(body).toEqual({
      message: resolveApiErrorMessage("RATE_LIMIT_EXCEEDED"),
      code: "RATE_LIMIT_EXCEEDED",
      meta: { timestamp: expect.any(String) as string, path: JOIN_PATH },
    });

    const retryAfter = Number(response.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(TTL_SECONDS);
  });

  it("sends no X-RateLimit-* or Retry-After-<tier> header on an allowed request or on a 429", async () => {
    await boot();
    const throttlerHeadersOf = (response: request.Response) =>
      Object.keys(response.headers).filter((name) => name.startsWith("x-ratelimit") || name.startsWith("retry-after-"));

    const allowed = await join();
    await exhaust(() => join(), SENSITIVE_LIMIT - 1);
    const rejected = await join().expect(429);
    const globalAllowed = await request(httpServer).get(ME_PATH).set(authHeader(TEST_OTHER_ACCESS_TOKEN));

    expect(allowed.status).not.toBe(429);
    expect(throttlerHeadersOf(allowed)).toEqual([]);
    expect(throttlerHeadersOf(globalAllowed)).toEqual([]);
    expect(throttlerHeadersOf(rejected)).toEqual([]);
    // The one rate-limit header clients get is the plain Retry-After, on the 429 only.
    expect(rejected.headers).toHaveProperty("retry-after");
    expect(allowed.headers).not.toHaveProperty("retry-after");
  });

  it("keys a tier by authenticated user, so one user's block leaves another on the same IP alone", async () => {
    await boot();
    await exhaust(() => join(), SENSITIVE_LIMIT);
    await join().expect(429);

    const response = await join(TEST_OTHER_ACCESS_TOKEN);

    expect(response.status).not.toBe(429);
  });

  it("limits invite previews like join, so tokens can't be probed", async () => {
    await boot();
    const preview = () => request(httpServer).get(PREVIEW_PATH).set(authHeader());
    await exhaust(preview, SENSITIVE_LIMIT);

    const response = await preview().expect(429);

    expect((response.body as ErrorBody).code).toBe("RATE_LIMIT_EXCEEDED");
  });

  it("limits the public invite route by address, with no access token", async () => {
    await boot();
    const read = () => request(httpServer).get(`/${API_GLOBAL_PREFIX}/events/invites/guessed-token/public`);
    await exhaust(read, SENSITIVE_LIMIT);

    const response = await read().expect(429);

    expect((response.body as ErrorBody).code).toBe("RATE_LIMIT_EXCEEDED");
  });

  it("limits a moderator's evidence reads on the sensitive tier", async () => {
    const context = await createTestApp((builder) =>
      builder.overrideProvider(rateLimitConfig.KEY).useValue(buildConfig()),
    );
    app = context.app;
    httpServer = app.getHttpServer() as Server;
    context.prisma.user.findUnique.mockResolvedValue({ ...buildUserWithDetails(), platformRole: "MODERATOR" } as never);
    context.prisma.report.findUnique.mockResolvedValue(null);
    const look = () =>
      request(httpServer).get(`/${API_GLOBAL_PREFIX}/admin/reports/${TEST_REPORT_ID}/evidence`).set(authHeader());
    await exhaust(look, SENSITIVE_LIMIT);

    const response = await look().expect(429);

    expect((response.body as ErrorBody).code).toBe("RATE_LIMIT_EXCEEDED");
  });

  it("returns 429 RATE_LIMIT_EXCEEDED on a photo report once the sensitive tier is spent, counted per user", async () => {
    const context = await createTestApp((builder) =>
      builder.overrideProvider(rateLimitConfig.KEY).useValue(buildConfig()),
    );
    app = context.app;
    httpServer = app.getHttpServer() as Server;
    context.prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
    // Every counted request reaches the handler and finds no photo.
    context.prisma.photo.findUnique.mockResolvedValue(null);
    const report = (token?: string) =>
      request(httpServer)
        .post(`/${API_GLOBAL_PREFIX}/photos/${TEST_PHOTO_ID}/reports`)
        .set(authHeader(token))
        .send({ reason: "SPAM" });
    await exhaust(() => report().expect(404), SENSITIVE_LIMIT);

    const response = await report().expect(429);

    expect((response.body as ErrorBody).code).toBe("RATE_LIMIT_EXCEEDED");
    await report(TEST_OTHER_ACCESS_TOKEN).expect(404);
  });

  it("answers a suspended account 403 ACCOUNT_SUSPENDED, never 429, past the sensitive limit, since the user tier never counts it", async () => {
    // Room in the per-IP default tier, so only the sensitive tier can answer 429.
    const config = buildConfig();
    config.tiers.default = { limit: 4 * SENSITIVE_LIMIT, ttlSeconds: TTL_SECONDS };
    await boot(config);
    const onboard = (token: string) => request(httpServer).post(ONBOARDING_PATH).set(authHeader(token)).send({});

    for (let i = 0; i <= SENSITIVE_LIMIT; i++) {
      const response = await onboard(TEST_SUSPENDED_ACCESS_TOKEN).expect(403);
      expect((response.body as ErrorBody).code).toBe("ACCOUNT_SUSPENDED");
    }

    // The guard refused before the tier was charged: the same account still has its whole budget.
    await exhaust(() => onboard(TEST_ACCESS_TOKEN), SENSITIVE_LIMIT);
    await onboard(TEST_ACCESS_TOKEN).expect(429);
  });

  describe("the uploads tier on photo uploads", () => {
    const UPLOADS_LIMIT = 3;

    // Its own uploads limit, and room in the per-IP default tier, so a 429 can only come from the uploads tier.
    const bootUploads = async () => {
      const config = buildConfig();
      config.tiers.uploads = { limit: UPLOADS_LIMIT, ttlSeconds: TTL_SECONDS };
      config.tiers.default = { limit: 10 * UPLOADS_LIMIT, ttlSeconds: TTL_SECONDS };
      await boot(config);
    };

    // An empty batch: the tier counts the request in its guard, before validation answers 400.
    const askForUploadUrls = (token?: string) =>
      request(httpServer).post(UPLOAD_URLS_PATH).set(authHeader(token)).send({ files: [] });
    const confirm = (token?: string) =>
      request(httpServer).post(CONFIRM_PATH).set(authHeader(token)).send({ photoIds: [] });

    it("returns 429 RATE_LIMIT_EXCEEDED with Retry-After on upload-urls once the uploads tier is spent", async () => {
      await bootUploads();
      await exhaust(() => askForUploadUrls(), UPLOADS_LIMIT);

      const response = await askForUploadUrls().expect(429);

      expect(response.body as ErrorBody).toEqual({
        message: resolveApiErrorMessage("RATE_LIMIT_EXCEEDED"),
        code: "RATE_LIMIT_EXCEEDED",
        meta: { timestamp: expect.any(String) as string, path: UPLOAD_URLS_PATH },
      });
      const retryAfter = Number(response.headers["retry-after"]);
      expect(retryAfter).toBeGreaterThanOrEqual(1);
      expect(retryAfter).toBeLessThanOrEqual(TTL_SECONDS);
    });

    it("keeps a second user's upload-urls bucket separate from the first user's", async () => {
      await bootUploads();
      await exhaust(() => askForUploadUrls(), UPLOADS_LIMIT);
      await askForUploadUrls().expect(429);

      // The second user, on the same IP, still has the whole budget.
      await exhaust(() => askForUploadUrls(TEST_OTHER_ACCESS_TOKEN), UPLOADS_LIMIT);
      await askForUploadUrls(TEST_OTHER_ACCESS_TOKEN).expect(429);
    });

    it("does not count confirm requests against the uploads tier", async () => {
      await bootUploads();
      await exhaust(() => confirm(), 2 * UPLOADS_LIMIT);

      // Confirming used none of the budget: the caller still gets all of it on upload-urls.
      await exhaust(() => askForUploadUrls(), UPLOADS_LIMIT);
      await askForUploadUrls().expect(429);
    });
  });

  it("applies the default tier per IP across routes and users, before authentication", async () => {
    await boot();
    // One unauthenticated request (401) and authenticated requests from two
    // users all draw from the same IP bucket.
    await request(httpServer).get(ME_PATH).expect(401);
    await exhaust(() => request(httpServer).get(ME_PATH).set(authHeader()), DEFAULT_LIMIT - 2);
    await exhaust(() => request(httpServer).get(ME_PATH).set(authHeader(TEST_OTHER_ACCESS_TOKEN)), 1);

    const response = await request(httpServer).get(ME_PATH).expect(429);

    expect((response.body as ErrorBody).code).toBe("RATE_LIMIT_EXCEEDED");
  });

  it("never throttles a route marked @SkipRateLimit()", async () => {
    await boot();

    await exhaust(() => request(httpServer).get(ROOT_PATH), DEFAULT_LIMIT + 2);

    // Skipped requests were not counted either: the whole default budget is still there.
    await exhaust(() => request(httpServer).get(ME_PATH), DEFAULT_LIMIT);
  });

  describe("client IP behind a proxy", () => {
    const fromClient = (ip: string) => request(httpServer).get(ME_PATH).set("X-Forwarded-For", ip);

    it("ignores X-Forwarded-For by default, so a caller cannot choose their own bucket", async () => {
      await boot();
      for (let i = 0; i < DEFAULT_LIMIT; i++) await fromClient(`203.0.113.${i}`).expect(401);

      await fromClient("203.0.113.250").expect(429);
    });

    it("keys on the forwarded client address when TRUST_PROXY is set", async () => {
      await boot(buildConfig({ trustProxy: true }));
      for (let i = 0; i < DEFAULT_LIMIT; i++) await fromClient("203.0.113.1").expect(401);

      await fromClient("203.0.113.1").expect(429);
      await fromClient("203.0.113.2").expect(401);
    });
  });

  it("is off for every other integration suite via RATE_LIMIT_ENABLED=false", async () => {
    ({ app } = await createTestApp());

    expect(app.get<RateLimitConfig>(rateLimitConfig.KEY).enabled).toBe(false);
  });
});
