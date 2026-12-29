import { INestApplication, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SchedulerRegistry } from "@nestjs/schedule";
import { Server } from "http";
import request from "supertest";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
import { BAD_REQUEST_CODE, NOT_FOUND_CODE } from "src/common/errors/http.errors";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { jobKey } from "src/common/scheduling/run-scheduled-job";
import { OrphanSourceRegistry } from "src/storage/orphan-source.registry";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import { createTestApp } from "./helpers/create-test-app";

describe("AppController (integration)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const context = await createTestApp();
    app = context.app;
  });

  afterAll(async () => {
    await app.close();
  });

  // The photo cleanup scheduler reads its config only when the cron fires, so an
  // unregistered namespace would surface in production rather than in any test.
  // Booting the real AppModule and resolving the keys is what catches it here.
  it("registers the photos config namespace the background jobs depend on", () => {
    const configService = app.get(ConfigService);

    expect(configService.get("photos.pendingCleanupMaxAgeHours")).toEqual(expect.any(Number));
    expect(configService.get("photos.pendingCleanupBatchSize")).toEqual(expect.any(Number));
    expect(configService.get("photos.pendingCleanupEnabled")).toEqual(expect.any(Boolean));
  });

  it("registers the storage config namespace the orphan reconciler depends on", () => {
    const configService = app.get(ConfigService);

    expect(configService.get("storage.orphanReconcilerEnabled")).toBe(false);
    expect(configService.get("storage.orphanReconcilerBatchSize")).toEqual(expect.any(Number));
    expect(configService.get("storage.orphanReconcilerMinObjectAgeHours")).toEqual(expect.any(Number));
  });

  // Sources register themselves from onModuleInit; a module that forgets to
  // import StorageModule or to provide its source would leave a prefix unswept.
  it("registers every owned S3 prefix with the orphan reconciler", () => {
    const sources = app
      .get(OrphanSourceRegistry, { strict: false })
      .getAll()
      .map((source) => [source.prefix, source.kind, source.policy]);

    expect([...sources].sort()).toEqual([
      ["avatars/", "avatars", "stops-kind"],
      ["derived/photos/", "photos", "stops-run"],
      ["event-covers/", "covers", "stops-kind"],
      ["evidence/", "evidence", "never-deletes"],
      ["photos/", "photos", "stops-run"],
    ]);
  });

  it("registers the scheduled jobs but leaves them stopped, so none fires during a test", () => {
    const jobs = [...app.get(SchedulerRegistry).getCronJobs().values()];

    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.filter((job) => job.isActive)).toEqual([]);
  });

  // GET /admin/metrics/app-health finds a job's runs by this name.
  it("names every scheduled job after its heartbeat", () => {
    const heartbeats = Object.values(ALERT_EVENTS).filter((event) => event.endsWith(".run_completed"));

    expect([...app.get(SchedulerRegistry).getCronJobs().keys()].sort()).toEqual(heartbeats.map(jobKey).sort());
  });

  it("listens on 127.0.0.1, where the requests go, so no other program can answer them", () => {
    expect((app.getHttpServer() as Server).address()).toMatchObject({ address: "127.0.0.1" });
  });

  it(`GET /${API_GLOBAL_PREFIX} returns Hello World`, async () => {
    const response = await request(app.getHttpServer() as Server)
      .get(`/${API_GLOBAL_PREFIX}`)
      .expect(200);

    const body = response.body as {
      data: string;
      meta: { timestamp: string; path: string };
    };

    expect(body).toMatchObject({
      data: "Hello World!",
      meta: {
        path: `/${API_GLOBAL_PREFIX}`,
      },
    });
    expect(typeof body.meta.timestamp).toBe("string");
  });

  // Answers hold people's data and links that open it. Without a rule iOS keeps
  // them in a cache on disk that signing out does not empty.
  it("tells every client to keep no answer: one that worked, an unknown route, and a body the parser refuses", async () => {
    const server = app.getHttpServer() as Server;
    const answers = [
      await request(server).get(`/${API_GLOBAL_PREFIX}`),
      await request(server).get("/no-such-route"),
      await request(server)
        .post(`/${API_GLOBAL_PREFIX}/events`)
        .set("Content-Type", "application/json")
        .send('{"title":'),
    ];

    expect(answers.map((answer) => answer.status)).toEqual([200, 404, 400]);
    for (const { headers } of answers) {
      expect(headers).toMatchObject({
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "frame-ancestors 'none'",
        "strict-transport-security": "max-age=31536000",
      });
      expect(headers).not.toHaveProperty("etag");
      expect(headers).not.toHaveProperty("x-powered-by");
    }
  });

  // Nest's own 404 for a route that does not exist is a NotFoundException from the
  // router, so it must come out of the same filter as every other error.
  it("answers an unknown route, and a real route without the /api/v2 prefix, with 404 NOT_FOUND in the error envelope", async () => {
    const missing = [
      `/${API_GLOBAL_PREFIX}/no-such-route`,
      "/no-such-route",
      // A real route (GET /api/v2/users/me), asked for without the global prefix.
      "/users/me",
    ];

    for (const path of missing) {
      const response = await request(app.getHttpServer() as Server).get(path);

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        message: resolveApiErrorMessage(NOT_FOUND_CODE),
        code: NOT_FOUND_CODE,
        meta: { timestamp: expect.any(String) as string, path },
      });
    }
  });

  // Body parsing runs before any guard, so none of these needs a token. Nest
  // turns only a JSON syntax error into an HTTP exception; the others reach
  // the filter as `http-errors` objects, and must not become a 500 that pages.
  describe("a request body the parser refuses", () => {
    const post = () => request(app.getHttpServer() as Server).post(`/${API_GLOBAL_PREFIX}/events`);
    let errorSpy: jest.SpyInstance;
    let warnSpy: jest.SpyInstance;

    beforeEach(() => {
      errorSpy = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      warnSpy = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    });

    afterEach(() => {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    });

    it.each<[string, number, () => request.Test]>([
      [
        "a body over the size limit",
        413,
        () =>
          post()
            .set("Content-Type", "application/json")
            .send(`{"name":"${"a".repeat(120_000)}"}`),
      ],
      [
        "a charset it can't read",
        415,
        () => post().set("Content-Type", "application/json; charset=latin9").send('{"name":"x"}'),
      ],
      [
        "a content encoding it can't read",
        415,
        () => post().set("Content-Type", "application/json").set("Content-Encoding", "compress").send('{"name":"x"}'),
      ],
      ["malformed JSON", 400, () => post().set("Content-Type", "application/json").send('{"name":')],
    ])("answers %s with %i and a generic code, not a 500", async (_case, status, send) => {
      const response = await send();

      expect(response.status).toBe(status);
      expect(response.body).toMatchObject({ code: BAD_REQUEST_CODE });
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it("logs a refused body at warn, since the access log never sees the request", async () => {
      await post().set("Content-Type", "application/json; charset=latin9").send('{"name":"x"}');

      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "request.body_rejected",
          method: "POST",
          statusCode: 415,
          errorReason: 'UnsupportedMediaTypeError: unsupported charset "LATIN9"',
        }),
        "Request body rejected",
      );
    });
  });
});
