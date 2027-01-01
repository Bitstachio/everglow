import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "generated/prisma/client";
import { PATH_METADATA, METHOD_METADATA } from "@nestjs/common/constants";
import { RequestMethod } from "@nestjs/common";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { Readable } from "node:stream";
import { BAD_REQUEST_CODE, NOT_FOUND_CODE } from "src/common/errors/http.errors";
import { PlatformModerationController } from "src/moderation/platform/platform-moderation.controller";
import { MemberlessEventPurgeService } from "src/moderation/evidence/memberless-event-purge.service";
import { EvidenceServiceMock } from "src/moderation/evidence/testing/evidence-service.mock";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import { hashProviderSub } from "src/users/deleted-provider-sub";
import request from "supertest";
import { TEST_TARGET_USER_ID, authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { expectApiError } from "./helpers/expect-api-error";
import { TEST_EVENT_ID, buildEvent } from "./helpers/events.fixtures";
import { TEST_PHOTO_ID } from "./helpers/photos.fixtures";
import {
  ADMIN_ROUTES,
  COVER_VERSION,
  DISMISS_AS_PLATFORM,
  NEVER_REPORTED,
  NOT_HELD,
  SHOWN_EVENT,
  SHOWN_HOLD,
  SHOWN_HOLD_QUERY,
  SHOWN_REVIEW,
  TEST_REPORT_ID,
  adminRoutePath,
  asModerator,
  withOpenReports,
  buildFailingEvidenceStream,
  buildReport,
  buildReportWithEvidence,
} from "./helpers/moderation.fixtures";
import { TEST_USER_ID, buildUserWithDetails } from "./helpers/users.fixtures";

const adminPath = (path: string) => `/${API_GLOBAL_PREFIX}/admin/${path}`;

describe("Platform moderation (integration)", () => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let httpServer: Server;
  const s3Service = {
    deleteObject: jest.fn(),
    deleteObjects: jest.fn(),
    getObjectStream: jest.fn(),
  };
  let evidence: EvidenceServiceMock;

  beforeAll(async () => {
    const context = await createTestApp((builder) => builder.overrideProvider(S3Service).useValue(s3Service));
    app = context.app;
    prisma = context.prisma;
    evidence = context.evidence;
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    mockReset(prisma);
    // Nobody is a moderator, so no report is kept for a verdict of its own.
    prisma.user.findMany.mockResolvedValue([]);
    prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
  });

  it.each([
    ["GET", "reports"],
    ["GET", `reports/${TEST_REPORT_ID}`],
    ["GET", `reports/${TEST_REPORT_ID}/evidence`],
    ["PATCH", `reports/${TEST_REPORT_ID}`],
    ["POST", `events/${TEST_EVENT_ID}/lift-review`],
  ])("answers 403 PLATFORM_MODERATOR_ONLY to anyone else on %s /admin/%s", async (method, path) => {
    const response = await request(httpServer)
      [method.toLowerCase() as "get" | "post" | "patch"](adminPath(path))
      .set(authHeader())
      .send(DISMISS_AS_PLATFORM)
      .expect(403);

    expect(response.body).toMatchObject({ code: "PLATFORM_MODERATOR_ONLY" });
    expect(prisma.report.findMany).not.toHaveBeenCalled();
  });

  it("lists the platform's queue with who filed each report and its evidence summary", async () => {
    asModerator(prisma);
    prisma.report.findMany.mockResolvedValue([buildReportWithEvidence()] as never);

    const response = await request(httpServer).get(adminPath("reports")).set(authHeader()).expect(200);

    const body = response.body as { data: { items: Record<string, unknown>[]; nextCursor: string | null } };
    expect(body.data.items).toHaveLength(1);
    expect(body.data.items[0]).toMatchObject({
      id: TEST_REPORT_ID,
      queue: "PLATFORM",
      reporterId: TEST_USER_ID,
      evidence: { quarantined: false, subjectUsername: "uploader" },
    });
    // The snapshot's keys never leave the API.
    expect(JSON.stringify(body)).not.toContain("photos/u/e/p");
  });

  // What each filter finds is in test/db/platform-report-list.db.spec.ts.
  it.each([
    ["one queue and status", "queue=ORGANIZERS&status=DISMISSED"],
    ["several", "queue=PLATFORM&queue=ORGANIZERS&status=ACTIONED&status=TARGET_GONE&reason=SPAM&reason=OTHER"],
    ["an empty search", "search=%20"],
    ["time left", "sort=TIME_LEFT"],
    ["when they closed", "sort=RECENTLY_CLOSED&status=ACTIONED&status=DISMISSED"],
    [
      "everything else",
      `eventId=${TEST_REPORT_ID}&reporterId=${TEST_USER_ID}&subjectUserId=${TEST_USER_ID}&search=lake`,
    ],
  ])("filters or sorts the list by %s", async (_what, query) => {
    asModerator(prisma);

    await request(httpServer)
      .get(adminPath(`reports?${query}`))
      .set(authHeader())
      .expect(200);
  });

  it.each([
    "queue=NOBODY",
    "status=OPEN&status=LOST",
    "reason=BORING",
    "sort=NEWEST",
    "sort=TIME_LEFT&status=DISMISSED",
    "sort=RECENTLY_CLOSED",
    "reporterId=me",
    "subjectUserId=me",
  ])("answers 400 to ?%s, reading no report", async (query) => {
    asModerator(prisma);

    await request(httpServer)
      .get(adminPath(`reports?${query}`))
      .set(authHeader())
      .expect(400);

    expect(prisma.report.findMany).not.toHaveBeenCalled();
  });

  describe("every /admin route", () => {
    const routeLabel = (method: string, path: string) => `${method.toUpperCase()} /admin/${path}`;
    const send = (method: (typeof ADMIN_ROUTES)[number][0], path: string, body?: object) =>
      request(httpServer)[method](adminPath(path)).send(body);
    // The five routes the 403 test above already covers.
    const coveredAbove = new Set([
      "get reports",
      "get reports/:reportId",
      "get reports/:reportId/evidence",
      "patch reports/:reportId",
      "post events/:eventId/lift-review",
    ]);

    it("lists every route of the controller in ADMIN_ROUTES", () => {
      expect(Reflect.getMetadata(PATH_METADATA, PlatformModerationController)).toBe("admin");
      const prototype = PlatformModerationController.prototype as unknown as Record<string, unknown>;
      const declared = Object.getOwnPropertyNames(prototype)
        .map((name) => prototype[name] as object)
        .filter((handler) => typeof handler === "function" && Reflect.hasMetadata(METHOD_METADATA, handler))
        .map((handler) => {
          const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod];
          return `${method.toLowerCase()} ${Reflect.getMetadata(PATH_METADATA, handler) as string}`;
        });

      expect(ADMIN_ROUTES.map(([method, path]) => `${method} ${path.split("?")[0]}`).sort()).toEqual(declared.sort());
    });

    it.each(ADMIN_ROUTES.map(([method, path, body]) => [routeLabel(method, path), method, path, body] as const))(
      "answers 401 without a token on %s",
      async (_label, method, path, body) => {
        await send(method, adminRoutePath(path), body).expect(401);

        // Nobody was identified, so the role was not even looked up.
        expect(prisma.user.findUnique).not.toHaveBeenCalled();
      },
    );

    it.each(
      ADMIN_ROUTES.filter(([method, path]) => !coveredAbove.has(`${method} ${path}`)).map(
        ([method, path, body]) => [routeLabel(method, path), method, path, body] as const,
      ),
    )(
      "answers 403 PLATFORM_MODERATOR_ONLY on %s, reading no report, event or user",
      async (_label, method, path, body) => {
        const response = await send(method, adminRoutePath(path), body).set(authHeader()).expect(403);

        expectApiError(response.body, "PLATFORM_MODERATOR_ONLY");
        // The guard's own read of the caller is the only lookup.
        expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
        expect(prisma.report.findUnique).not.toHaveBeenCalled();
        expect(prisma.event.findUnique).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it.each(
      ADMIN_ROUTES.filter(([, path]) => path.includes(":")).map(
        ([method, path, body]) => [routeLabel(method, path), method, path, body] as const,
      ),
    )("returns 400 for a non-UUID id on %s, as a moderator", async (_label, method, path, body) => {
      asModerator(prisma);

      await send(method, adminRoutePath(path, "not-a-uuid"), body).set(authHeader()).expect(400);

      // Rejected before the handler: only the guard's read of the caller ran.
      expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
      expect(prisma.report.findUnique).not.toHaveBeenCalled();
      expect(prisma.event.findUnique).not.toHaveBeenCalled();
    });
  });

  describe("evidence", () => {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

    beforeEach(() => {
      s3Service.getObjectStream.mockReset();
      s3Service.getObjectStream.mockImplementation(() =>
        Promise.resolve({ body: Readable.from([bytes]), contentType: "image/jpeg", contentLength: bytes.length }),
      );
    });

    it("streams the reported object to a moderator, uncached and with no URL to forward", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence() as never);

      const response = await request(httpServer)
        .get(adminPath(`reports/${TEST_REPORT_ID}/evidence`))
        .set(authHeader())
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);

      expect(response.headers["content-type"]).toBe("image/jpeg");
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.headers["content-length"]).toBe(String(bytes.length));
      expect(response.body).toEqual(bytes);
      expect(s3Service.getObjectStream).toHaveBeenCalledWith("photos/u/e/p");
    });

    it("refuses a closed report that isn't held with 403 EVIDENCE_REPORT_CLOSED", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence({ status: "DISMISSED" }) as never);

      const response = await request(httpServer)
        .get(adminPath(`reports/${TEST_REPORT_ID}/evidence`))
        .set(authHeader())
        .expect(403);

      expectApiError(response.body, "EVIDENCE_REPORT_CLOSED", { reportId: TEST_REPORT_ID });
      expect(s3Service.getObjectStream).not.toHaveBeenCalled();
    });

    it("opens a closed report that is held", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(
        buildReportWithEvidence({ status: "ACTIONED", holdUntil: new Date(Date.now() + 86_400_000) }) as never,
      );

      await request(httpServer)
        .get(adminPath(`reports/${TEST_REPORT_ID}/evidence`))
        .set(authHeader())
        .expect(200);
    });

    it("answers 404 EVIDENCE_NOT_AVAILABLE when the object is gone", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence() as never);
      s3Service.getObjectStream.mockResolvedValue(null);

      const response = await request(httpServer)
        .get(adminPath(`reports/${TEST_REPORT_ID}/evidence`))
        .set(authHeader())
        .expect(404);

      expectApiError(response.body, "EVIDENCE_NOT_AVAILABLE", { reportId: TEST_REPORT_ID });
    });

    it("sends no Content-Length when S3 gives no length", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence() as never);
      s3Service.getObjectStream.mockResolvedValue({ body: Readable.from([bytes]) });

      const response = await request(httpServer)
        .get(adminPath(`reports/${TEST_REPORT_ID}/evidence`))
        .set(authHeader())
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);

      expect(response.headers["content-length"]).toBeUndefined();
      expect(response.headers["transfer-encoding"]).toBe("chunked");
      // The snapshot's content type stands in for the one S3 left out.
      expect(response.headers["content-type"]).toBe("image/jpeg");
      expect(response.body).toEqual(bytes);
    });

    it("ends the response when the S3 stream fails mid-body, and serves the next request normally", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence() as never);
      s3Service.getObjectStream.mockResolvedValueOnce({ body: buildFailingEvidenceStream(bytes) });
      const evidencePath = adminPath(`reports/${TEST_REPORT_ID}/evidence`);

      // The headers and the first chunk are out, so there is no status left to change: the connection just ends.
      await expect(request(httpServer).get(evidencePath).set(authHeader())).rejects.toThrow();

      const next = await request(httpServer).get(evidencePath).set(authHeader()).expect(200);
      expect(next.headers["content-length"]).toBe(String(bytes.length));
    });
  });

  describe("listing and reading reports", () => {
    const listPath = adminPath("reports");

    it.each([
      ["an unknown queue", { queue: "NOBODY" }],
      ["an unknown status", { status: "PENDING" }],
      ["an eventId that is not a UUID", { eventId: "not-a-uuid" }],
      ["a limit over the maximum", { limit: "101" }],
    ])("returns 400 for %s", async (_name, query) => {
      asModerator(prisma);

      await request(httpServer).get(listPath).query(query).set(authHeader()).expect(400);

      expect(prisma.report.findMany).not.toHaveBeenCalled();
    });

    it.each([
      ["text that is not a cursor", "not-a-cursor"],
      ["a timestamp that is not a date", Buffer.from(`tomorrow|${TEST_REPORT_ID}`).toString("base64url")],
      ["an id that is not a UUID", Buffer.from("2026-01-01T00:00:00.000Z|42").toString("base64url")],
    ])("returns 400 for a malformed cursor: %s", async (_name, cursor) => {
      asModerator(prisma);

      const response = await request(httpServer).get(listPath).query({ cursor }).set(authHeader()).expect(400);

      expect(response.body).toMatchObject({ code: BAD_REQUEST_CODE });
      expect(prisma.report.findMany).not.toHaveBeenCalled();
    });

    it("returns 404 for an unknown report", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(null);

      const response = await request(httpServer)
        .get(adminPath(`reports/${TEST_REPORT_ID}`))
        .set(authHeader())
        .expect(404);

      expect(response.body).toMatchObject({ code: NOT_FOUND_CODE });
    });
  });

  describe("holds", () => {
    it("refuses a hold in the past with 400", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence() as never);

      await request(httpServer)
        .put(adminPath(`reports/${TEST_REPORT_ID}/hold`))
        .set(authHeader())
        .send({ until: "2020-01-01T00:00:00.000Z", reason: "LEGAL", shown: NOT_HELD })
        .expect(400);
      expect(prisma.report.update).not.toHaveBeenCalled();
    });

    it("refuses a hold more than 3 years away with 400", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence() as never);
      const tooFar = new Date(Date.now() + 4 * 365 * 86_400_000).toISOString();

      await request(httpServer)
        .put(adminPath(`reports/${TEST_REPORT_ID}/hold`))
        .set(authHeader())
        .send({ until: tooFar, reason: "LEGAL", shown: NOT_HELD })
        .expect(400);
    });

    it("sets a hold within 3 years", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence() as never);
      prisma.report.update.mockResolvedValue(buildReportWithEvidence() as never);
      const until = new Date(Date.now() + 90 * 86_400_000);

      await request(httpServer)
        .put(adminPath(`reports/${TEST_REPORT_ID}/hold`))
        .set(authHeader())
        .send({ until: until.toISOString(), reason: "LAW_ENFORCEMENT", shown: NOT_HELD })
        .expect(200);
      expect(prisma.report.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { holdUntil: until, holdReason: "LAW_ENFORCEMENT" } }),
      );
    });

    it("discards an actioned intimate image's evidence copy when its hold is released", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(
        buildReportWithEvidence({
          reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
          status: "ACTIONED",
          holdUntil: new Date(SHOWN_HOLD.holdUntil),
          holdReason: "LEGAL",
        }) as never,
      );

      await request(httpServer)
        .delete(adminPath(`reports/${TEST_REPORT_ID}/hold`))
        .query({ ...SHOWN_HOLD, status: "ACTIONED" })
        .set(authHeader())
        .expect(200);

      expect(prisma.report.update).toHaveBeenCalledWith({
        where: { id: TEST_REPORT_ID },
        data: { holdUntil: null, holdReason: null },
      });
      expect(evidence.discardImages).toHaveBeenCalledWith([TEST_REPORT_ID], expect.any(Date));
    });

    // A hold that is valid but for what the case changes, so the 400 can only come from that.
    const validHold = () => ({
      until: new Date(Date.now() + 90 * 86_400_000).toISOString(),
      reason: "LEGAL",
      shown: NOT_HELD,
    });

    it.each<[string, () => object]>([
      ["an unknown reason", () => ({ ...validHold(), reason: "BECAUSE" })],
      ["no reason", () => ({ ...validHold(), reason: undefined })],
      ["nothing about what the page showed", () => ({ ...validHold(), shown: undefined })],
      ...Object.keys(NOT_HELD).map((field): [string, () => object] => [
        `no shown ${field}`,
        () => ({ ...validHold(), shown: { ...NOT_HELD, [field]: undefined } }),
      ]),
      ["an until that is not a date", () => ({ ...validHold(), until: "next week" })],
    ])("returns 400 for a hold with %s", async (_name, buildBody) => {
      asModerator(prisma);

      await request(httpServer)
        .put(adminPath(`reports/${TEST_REPORT_ID}/hold`))
        .set(authHeader())
        .send(buildBody())
        .expect(400);

      expect(prisma.report.findUnique).not.toHaveBeenCalled();
      expect(prisma.report.update).not.toHaveBeenCalled();
    });

    it("returns 404 for an unknown report once until is valid, changing nothing", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(null);

      const response = await request(httpServer)
        .put(adminPath(`reports/${TEST_REPORT_ID}/hold`))
        .set(authHeader())
        .send(validHold())
        .expect(404);

      expect(response.body).toMatchObject({ code: NOT_FOUND_CODE });
      expect(prisma.report.update).not.toHaveBeenCalled();
    });

    it("returns 200 with holdUntil and holdReason null after a release", async () => {
      asModerator(prisma);
      prisma.report.findUnique
        .mockResolvedValueOnce(
          buildReportWithEvidence({ holdUntil: new Date(SHOWN_HOLD.holdUntil), holdReason: "LEGAL" }) as never,
        )
        .mockResolvedValueOnce(buildReportWithEvidence() as never);

      const response = await request(httpServer)
        .delete(adminPath(`reports/${TEST_REPORT_ID}/hold?${SHOWN_HOLD_QUERY}`))
        .set(authHeader())
        .expect(200);

      const body = response.body as { data: Record<string, unknown> };
      expect(body.data).toMatchObject({ id: TEST_REPORT_ID, holdUntil: null, holdReason: null });
    });

    it("returns 400 for a release that doesn't say the status", async () => {
      asModerator(prisma);

      await request(httpServer)
        .delete(adminPath(`reports/${TEST_REPORT_ID}/hold`))
        .query({ holdUntil: SHOWN_HOLD.holdUntil, holdReason: SHOWN_HOLD.holdReason })
        .set(authHeader())
        .expect(400);

      expect(prisma.report.findUnique).not.toHaveBeenCalled();
    });

    it.each(["holdUntil", "holdReason"])(
      "answers 409, releasing nothing, when a held report was shown without %s",
      async (field) => {
        asModerator(prisma);
        evidence.discardImages.mockClear();
        prisma.report.findUnique.mockResolvedValue(
          buildReportWithEvidence({ holdUntil: new Date(SHOWN_HOLD.holdUntil), holdReason: "LEGAL" }) as never,
        );

        const response = await request(httpServer)
          .delete(adminPath(`reports/${TEST_REPORT_ID}/hold`))
          .query({ ...SHOWN_HOLD, [field]: undefined })
          .set(authHeader())
          .expect(409);

        expectApiError(response.body, "CHANGED_SINCE_SHOWN");
        expect(prisma.report.update).not.toHaveBeenCalled();
        expect(evidence.discardImages).not.toHaveBeenCalled();
      },
    );

    // What api/docs/alerting.md asks for after report.evidence.copy_failed.
    it("discards a removed intimate image's copy again on a report without a hold", async () => {
      asModerator(prisma);
      evidence.discardImages.mockClear();
      prisma.report.findUnique.mockResolvedValue(
        buildReportWithEvidence({ reason: "NON_CONSENSUAL_INTIMATE_IMAGE", status: "ACTIONED" }) as never,
      );

      await request(httpServer)
        .delete(adminPath(`reports/${TEST_REPORT_ID}/hold?status=ACTIONED`))
        .set(authHeader())
        .expect(200);

      expect(evidence.discardImages).toHaveBeenCalledWith([TEST_REPORT_ID], expect.any(Date));
      expect(prisma.report.update).not.toHaveBeenCalled();
      expect(prisma.adminAuditEntry.create).not.toHaveBeenCalled();
    });

    // Who gets which answer is in test/db/staff-action-conflicts.db.spec.ts.
    it("answers 409 with who changed the hold when the page was old", async () => {
      asModerator(prisma);
      evidence.discardImages.mockClear();
      prisma.report.findUnique.mockResolvedValue(
        buildReportWithEvidence({ holdUntil: new Date("2027-06-01T00:00:00.000Z"), holdReason: "LEGAL" }) as never,
      );
      const at = new Date("2026-12-01T10:00:00.000Z");
      prisma.adminAuditEntry.findFirst.mockResolvedValue({ actorId: TEST_TARGET_USER_ID, createdAt: at } as never);
      prisma.user.findMany.mockResolvedValue([
        { id: TEST_TARGET_USER_ID, details: { name: "Maya", username: "maya" } },
      ] as never);

      const response = await request(httpServer)
        .delete(adminPath(`reports/${TEST_REPORT_ID}/hold?${SHOWN_HOLD_QUERY}`))
        .set(authHeader())
        .expect(409);

      expectApiError(response.body, "CHANGED_SINCE_SHOWN");
      expect(response.body).toMatchObject({
        lastChange: {
          at: at.toISOString(),
          by: { id: TEST_TARGET_USER_ID, name: "Maya", username: "maya" },
          byCaller: false,
        },
      });
      expect(prisma.report.update).not.toHaveBeenCalled();
      expect(evidence.discardImages).not.toHaveBeenCalled();
    });

    it("returns 404 for an unknown report on release, discarding nothing", async () => {
      asModerator(prisma);
      evidence.discardImages.mockClear();
      prisma.report.findUnique.mockResolvedValue(null);

      const response = await request(httpServer)
        .delete(adminPath(`reports/${TEST_REPORT_ID}/hold?${SHOWN_HOLD_QUERY}`))
        .set(authHeader())
        .expect(404);

      expect(response.body).toMatchObject({ code: NOT_FOUND_CODE });
      expect(prisma.report.update).not.toHaveBeenCalled();
      expect(evidence.discardImages).not.toHaveBeenCalled();
    });
  });

  describe("authority reports", () => {
    const path = adminPath(`reports/${TEST_REPORT_ID}/authority-report`);

    it("returns 200 with the reference and a hold a year from submittedAt", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence({ reason: "CHILD_SAFETY" }) as never);
      prisma.report.update.mockImplementation(((args: { data: Record<string, unknown> }) =>
        Promise.resolve(buildReportWithEvidence({ reason: "CHILD_SAFETY", ...args.data }))) as never);
      const submittedAt = new Date(Date.now() - 10 * 86_400_000);
      const holdUntil = new Date(submittedAt.getTime() + 365 * 86_400_000);

      const response = await request(httpServer)
        .put(path)
        .set(authHeader())
        .send({ reference: "NCMEC-123", submittedAt: submittedAt.toISOString(), shown: NEVER_REPORTED })
        .expect(200);

      const body = response.body as { data: Record<string, unknown> };
      expect(body.data).toMatchObject({
        id: TEST_REPORT_ID,
        authorityReference: "NCMEC-123",
        authorityReportedAt: submittedAt.toISOString(),
        holdUntil: holdUntil.toISOString(),
        holdReason: "CHILD_SAFETY",
      });
      expect(prisma.report.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            authorityReference: "NCMEC-123",
            authorityReportedAt: submittedAt,
            holdUntil,
            holdReason: "CHILD_SAFETY",
          },
        }),
      );
    });

    it.each([
      ["an empty reference", { reference: "", shown: NEVER_REPORTED }],
      ["a reference over 100 characters", { reference: "r".repeat(101), shown: NEVER_REPORTED }],
      ["an unknown property", { reference: "NCMEC-123", note: "x", shown: NEVER_REPORTED }],
      ["nothing about what the page showed", { reference: "NCMEC-123" }],
      ["null for what the page showed", { reference: "NCMEC-123", shown: null }],
      ["no shown number", { reference: "NCMEC-123", shown: { authorityReportedAt: null } }],
      ["no shown date", { reference: "NCMEC-123", shown: { authorityReference: null } }],
    ])("returns 400 for %s", async (_name, body) => {
      asModerator(prisma);

      await request(httpServer).put(path).set(authHeader()).send(body).expect(400);

      expect(prisma.report.findUnique).not.toHaveBeenCalled();
      expect(prisma.report.update).not.toHaveBeenCalled();
    });

    it("returns 404 for an unknown report, changing nothing", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(null);

      const response = await request(httpServer)
        .put(path)
        .set(authHeader())
        .send({ reference: "NCMEC-123", shown: NEVER_REPORTED })
        .expect(404);

      expect(response.body).toMatchObject({ code: NOT_FOUND_CODE });
      expect(prisma.report.update).not.toHaveBeenCalled();
    });
  });

  // What it counts is in test/db/photos-lost-to-dismissal.db.spec.ts.
  describe("lossIfDismissed", () => {
    const reportPath = adminPath(`reports/${TEST_REPORT_ID}`);
    const lossIfDismissed = (response: request.Response) =>
      (response.body as { data: { lossIfDismissed: object | null } }).data.lossIfDismissed;

    beforeEach(() => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence() as never);
      prisma.report.findMany.mockResolvedValue([]);
      prisma.event.findUnique.mockResolvedValue({
        ...buildEvent({ galleryClosesAt: new Date("2026-01-01T00:00:00.000Z") }),
        _count: { eventAccesses: 3 },
      } as never);
      prisma.photo.count.mockResolvedValue(1);
    });

    it("is in the answer for an open report, and still there after it is put on hold", async () => {
      const opened = await request(httpServer).get(reportPath).set(authHeader()).expect(200);
      expect(lossIfDismissed(opened)).toEqual({ photos: 1, event: false });
      // For a dashboard from before lossIfDismissed.
      expect(opened.body).toMatchObject({ data: { photosDeletedIfDismissed: 1 } });

      prisma.report.update.mockResolvedValue(buildReportWithEvidence() as never);
      const held = await request(httpServer)
        .put(`${reportPath}/hold`)
        .set(authHeader())
        .send({ until: new Date(Date.now() + 86_400_000).toISOString(), reason: "LEGAL", shown: NOT_HELD })
        .expect(200);
      expect(lossIfDismissed(held)).toEqual({ photos: 1, event: false });
    });

    it("comes with when the newest report on the same photo was filed", async () => {
      const createdAt = new Date("2026-12-01T00:00:00.000Z");
      prisma.report.findFirst.mockResolvedValue({ createdAt } as never);

      const opened = await request(httpServer).get(reportPath).set(authHeader()).expect(200);

      expect(opened.body).toMatchObject({ data: { newestTargetReportAt: createdAt.toISOString() } });
    });
  });

  it("dismisses a report as the platform", async () => {
    asModerator(prisma);
    prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence() as never);
    prisma.report.updateManyAndReturn
      .mockResolvedValueOnce([buildReport({ status: "DISMISSED" })])
      .mockResolvedValueOnce([]);

    await request(httpServer)
      .patch(adminPath(`reports/${TEST_REPORT_ID}`))
      .set(authHeader())
      .send(DISMISS_AS_PLATFORM)
      .expect(200);

    expect(prisma.report.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "DISMISSED",
          closedByRole: "PLATFORM",
          resolvedById: TEST_USER_ID,
        }) as unknown,
      }),
    );
  });

  // What counts as newer, and which reports a dismissal closes, is in test/db/staff-action-conflicts.db.spec.ts.
  it("answers 409 to a dismissal from before another report was filed, and closes neither", async () => {
    asModerator(prisma);
    prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence() as never);
    const filedAt = new Date(new Date(DISMISS_AS_PLATFORM.shown.newestTargetReportAt).getTime() + 1);
    prisma.report.findFirst.mockResolvedValue({ createdAt: filedAt } as never);
    prisma.report.updateManyAndReturn.mockResolvedValue([buildReport({ status: "DISMISSED" })]);

    const response = await request(httpServer)
      .patch(adminPath(`reports/${TEST_REPORT_ID}`))
      .set(authHeader())
      .send(DISMISS_AS_PLATFORM)
      .expect(409);

    expectApiError(response.body, "CHANGED_SINCE_SHOWN");
    expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.adminAuditEntry.create).not.toHaveBeenCalled();
  });

  describe("resolving a report as the platform", () => {
    const path = adminPath(`reports/${TEST_REPORT_ID}`);

    it("returns 404 for an unknown report", async () => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).patch(path).set(authHeader()).send(DISMISS_AS_PLATFORM).expect(404);

      expect(response.body).toMatchObject({ code: NOT_FOUND_CODE });
      expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
    });

    it("returns 200 with the platform view, reporter and authority reference included, after REMOVE_PHOTO", async () => {
      asModerator(prisma);
      const open = buildReportWithEvidence({ authorityReference: "NCMEC-123" });
      const actioned = {
        ...open,
        status: "ACTIONED" as const,
        closedReason: "PHOTO_REMOVED" as const,
        closedByRole: "PLATFORM" as const,
        resolvedById: TEST_USER_ID,
        resolvedAt: new Date(),
      };
      // Read to decide the verdict, then again for the answer.
      prisma.report.findUnique.mockResolvedValueOnce(open as never).mockResolvedValueOnce(actioned as never);
      prisma.photo.findUnique.mockResolvedValue({ id: TEST_PHOTO_ID, s3Key: "photos/u/e/p", addedById: null } as never);
      prisma.report.updateManyAndReturn.mockResolvedValueOnce([actioned]).mockResolvedValueOnce([]);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      s3Service.deleteObjects.mockImplementation((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] }));

      const response = await request(httpServer)
        .patch(path)
        .set(authHeader())
        .send({ action: "REMOVE_PHOTO" })
        .expect(200);

      const body = response.body as { data: Record<string, unknown> };
      expect(body.data).toMatchObject({
        id: TEST_REPORT_ID,
        status: "ACTIONED",
        closedReason: "PHOTO_REMOVED",
        closedByRole: "PLATFORM",
        resolvedById: TEST_USER_ID,
        reporterId: TEST_USER_ID,
        authorityReference: "NCMEC-123",
        evidence: { quarantined: false, subjectUsername: "uploader" },
      });
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: TEST_PHOTO_ID } });
      expect(evidence.discardImages).toHaveBeenCalledWith([TEST_REPORT_ID]);
    });

    it("says that the event has another cover, on the report and in the answer to the verdict that removed the reported one", async () => {
      asModerator(prisma);
      const open = buildReportWithEvidence({
        targetType: "EVENT",
        photoId: null,
        reportedUserId: null,
        reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
      });
      // Once removed, only the picture's hash is left of it (EvidenceService.discardImages).
      const actioned = {
        ...open,
        status: "ACTIONED" as const,
        evidence: { ...open.evidence, objectS3Key: null, sha256: "a".repeat(64) },
      };
      prisma.report.findUnique
        .mockResolvedValueOnce(open as never)
        .mockResolvedValueOnce(open as never)
        .mockResolvedValue(actioned as never);
      prisma.event.findUnique.mockResolvedValue({
        ...buildEvent({ coverS3Key: "event-covers/newer" }),
        _count: { eventAccesses: 1 },
      } as never);
      prisma.report.updateManyAndReturn.mockResolvedValueOnce([actioned]).mockResolvedValue([]);
      prisma.report.findMany.mockResolvedValue([]);
      prisma.photo.findMany.mockResolvedValue([]);
      prisma.event.updateMany.mockResolvedValue({ count: 0 });

      const opened = await request(httpServer).get(path).set(authHeader()).expect(200);
      expect(opened.body).toMatchObject({ data: { status: "OPEN", eventHasAnotherCover: true } });

      const removed = await request(httpServer)
        .patch(path)
        .set(authHeader())
        .send({ action: "REMOVE_PHOTO" })
        .expect(200);
      expect(removed.body).toMatchObject({ data: { status: "ACTIONED", eventHasAnotherCover: true } });

      const later = await request(httpServer).get(path).set(authHeader()).expect(200);
      expect(later.body).toMatchObject({ data: { status: "ACTIONED", eventHasAnotherCover: true } });
    });

    it("removes the profile picture a member report keeps, and says that the person has another one", async () => {
      asModerator(prisma);
      const open = buildReportWithEvidence({ targetType: "MEMBER", photoId: null, reason: "NUDITY_OR_SEXUAL" });
      const reported = { ...open, evidence: { ...open.evidence, objectS3Key: "avatars/reported" } };
      const actioned = { ...reported, status: "ACTIONED" as const };
      prisma.report.findUnique.mockResolvedValueOnce(reported as never).mockResolvedValue(actioned as never);
      prisma.userDetails.findUnique.mockResolvedValue({ avatarS3Key: "avatars/newer" } as never);
      prisma.report.updateManyAndReturn.mockResolvedValueOnce([actioned]).mockResolvedValue([]);
      prisma.report.findMany.mockResolvedValue([]);
      prisma.userDetails.updateMany.mockResolvedValue({ count: 0 });

      const removed = await request(httpServer)
        .patch(path)
        .set(authHeader())
        .send({ action: "REMOVE_PHOTO" })
        .expect(200);

      expect(removed.body).toMatchObject({ data: { status: "ACTIONED", memberHasAnotherPicture: true } });
      expect(prisma.userDetails.updateMany).toHaveBeenCalledWith({
        where: { userId: reported.reportedUserId, avatarS3Key: "avatars/reported" },
        data: { avatarS3Key: null, avatarSha256: null },
      });
    });
  });

  describe("dismissing event reports", () => {
    const eventReport = (overrides: Parameters<typeof buildReport>[0] = {}) =>
      buildReportWithEvidence({ targetType: "EVENT", photoId: null, reportedUserId: null, ...overrides });
    const underReviewAt = new Date("2026-10-30T12:00:00.000Z");

    beforeEach(() => {
      asModerator(prisma);
      prisma.report.findUnique.mockResolvedValue(eventReport() as never);
      prisma.report.updateManyAndReturn
        .mockResolvedValueOnce([buildReport({ targetType: "EVENT", status: "DISMISSED" })])
        .mockResolvedValueOnce([]);
      prisma.$queryRaw.mockResolvedValue([{ underReviewAt }]);
    });

    it("lifts the review in the same transaction when the last OPEN event report is dismissed", async () => {
      prisma.report.count.mockResolvedValue(0);

      await request(httpServer)
        .patch(adminPath(`reports/${TEST_REPORT_ID}`))
        .set(authHeader())
        .send(DISMISS_AS_PLATFORM)
        .expect(200);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.report.count).toHaveBeenCalledWith({
        where: { eventId: TEST_EVENT_ID, targetType: "EVENT", status: "OPEN" },
      });
      expect(prisma.event.update).toHaveBeenCalledWith({ where: { id: TEST_EVENT_ID }, data: { underReviewAt: null } });
    });

    it("keeps the review while another event report is OPEN", async () => {
      withOpenReports(prisma, 1);

      await request(httpServer)
        .patch(adminPath(`reports/${TEST_REPORT_ID}`))
        .set(authHeader())
        .send(DISMISS_AS_PLATFORM)
        .expect(200);

      expect(prisma.event.update).not.toHaveBeenCalled();
    });
  });

  describe("event enforcement routes", () => {
    // Each route with the write it makes on a live event.
    const routes = [
      ["suspend", "post", `events/${TEST_EVENT_ID}/suspend`, undefined, () => prisma.event.update],
      ["restore", "post", `events/${TEST_EVENT_ID}/restore`, { shown: SHOWN_EVENT }, () => prisma.event.update],
      [
        "edit",
        "patch",
        `events/${TEST_EVENT_ID}`,
        { title: "Renamed", shown: { title: "Summer BBQ" } },
        () => prisma.event.update,
      ],
      [
        "cover removal",
        "delete",
        `events/${TEST_EVENT_ID}/cover?coverVersion=${COVER_VERSION}`,
        undefined,
        () => prisma.event.update,
      ],
      ["delete", "delete", `events/${TEST_EVENT_ID}`, undefined, () => prisma.event.delete],
    ] as const;

    beforeEach(() => {
      asModerator(prisma);
      // A restore reads the event's review under a lock.
      prisma.$queryRaw.mockResolvedValue([{ underReviewAt: new Date(SHOWN_EVENT.underReviewAt) }]);
      s3Service.deleteObject.mockReset();
      s3Service.deleteObjects.mockReset();
      evidence.discardImages.mockClear();
    });

    it.each(routes)("answers 204 with no body on %s", async (_name, method, path, body, write) => {
      prisma.event.findUnique.mockResolvedValue({
        ...buildEvent({ underReviewAt: new Date(SHOWN_EVENT.underReviewAt), coverS3Key: "covers/e/c" }),
        _count: { eventAccesses: 1 },
      } as never);
      prisma.report.updateMany.mockResolvedValue({ count: 0 });
      prisma.report.updateManyAndReturn.mockResolvedValue([]);
      prisma.photo.findMany.mockResolvedValue([]);
      prisma.event.update.mockResolvedValue(buildEvent());
      prisma.event.delete.mockResolvedValue(buildEvent());
      prisma.event.updateMany.mockResolvedValue({ count: 1 });
      s3Service.deleteObject.mockResolvedValue(undefined);

      const response = await request(httpServer)[method](adminPath(path)).set(authHeader()).send(body).expect(204);

      expect(response.text).toBe("");
      expect(response.body).toEqual({});
      expect(write()).toHaveBeenCalledTimes(1);
    });

    it.each(routes)("answers 404 for an unknown event on %s", async (_name, method, path, body) => {
      prisma.event.findUnique.mockResolvedValue(null);

      const response = await request(httpServer)[method](adminPath(path)).set(authHeader()).send(body).expect(404);

      expect(response.body).toMatchObject({ code: NOT_FOUND_CODE });
      expect(prisma.report.updateMany).not.toHaveBeenCalled();
      expect(prisma.event.update).not.toHaveBeenCalled();
      expect(prisma.event.updateMany).not.toHaveBeenCalled();
      expect(prisma.event.delete).not.toHaveBeenCalled();
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(evidence.discardImages).not.toHaveBeenCalled();
    });

    it.each([
      ["a date", { date: "2030-01-01" }],
      ["a timezone", { timezone: "America/Toronto" }],
      ["a gallery length", { galleryWindowDays: 7 }],
      ["a field the event does not have", { suspendedAt: null }],
      ["a title over 100 characters", { title: "t".repeat(101) }],
      ["nothing about what the page showed", { title: "Renamed", shown: undefined }],
      ["no title", {}],
      ["a description, which staff can't see", { title: "Renamed", description: null }],
      [
        "a description and the one the page showed, as it was once sent",
        { title: "Renamed", description: null, shown: { title: "Summer BBQ", description: null } },
      ],
      ["the description the page showed", { title: "Renamed", shown: { title: "Summer BBQ", description: null } }],
      ["null for the title the page showed", { title: "Renamed", shown: { title: null } }],
    ])("returns 400 for a PATCH with %s", async (_name, body) => {
      await request(httpServer)
        .patch(adminPath(`events/${TEST_EVENT_ID}`))
        .set(authHeader())
        .send({ shown: { title: "Summer BBQ" }, ...body })
        .expect(400);

      expect(prisma.event.findUnique).not.toHaveBeenCalled();
      expect(prisma.event.update).not.toHaveBeenCalled();
    });

    it.each([
      ["restore", SHOWN_EVENT],
      ["lift-review", SHOWN_REVIEW],
    ])("returns 400 for a %s from a review date that Postgres can't read", async (action, shown) => {
      await request(httpServer)
        .post(adminPath(`events/${TEST_EVENT_ID}/${action}`))
        .set(authHeader())
        .send({ shown: { ...shown, underReviewAt: "0000-01-01T00:00:00Z" } })
        .expect(400);
    });

    it.each(["", "?coverVersion=", "?coverVersion=%00", "?coverVersion=a%00b"])(
      "returns 400 for a cover removal that ends in '%s'",
      async (query) => {
        await request(httpServer)
          .delete(adminPath(`events/${TEST_EVENT_ID}/cover${query}`))
          .set(authHeader())
          .expect(400);

        expect(prisma.event.findUnique).not.toHaveBeenCalled();
      },
    );
  });

  describe("a moderator's own case", () => {
    beforeEach(() => {
      asModerator(prisma);
      prisma.user.findMany.mockResolvedValue([{ id: TEST_USER_ID }, { id: "another-moderator" }] as never);
      s3Service.getObjectStream.mockClear();
    });

    it("answers 403 CANNOT_RESOLVE_OWN_REPORT to a verdict on a report they filed, writing nothing", async () => {
      prisma.report.findUnique.mockResolvedValue(buildReportWithEvidence() as never);
      prisma.report.findMany.mockResolvedValue([{ reporterId: TEST_USER_ID, reportedUserId: null }] as never);

      const response = await request(httpServer)
        .patch(adminPath(`reports/${TEST_REPORT_ID}`))
        .set(authHeader())
        .send(DISMISS_AS_PLATFORM)
        .expect(403);

      expectApiError(response.body, "CANNOT_RESOLVE_OWN_REPORT", { reportId: TEST_REPORT_ID });
      expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
    });

    it.each([
      ["post", "suspend", `events/${TEST_EVENT_ID}/suspend`, undefined],
      ["post", "restore", `events/${TEST_EVENT_ID}/restore`, { shown: SHOWN_EVENT }],
      ["post", "lift-review", `events/${TEST_EVENT_ID}/lift-review`, { shown: SHOWN_REVIEW }],
      ["patch", "edit", `events/${TEST_EVENT_ID}`, { title: "Renamed", shown: { title: "Summer BBQ" } }],
      ["delete", "cover removal", `events/${TEST_EVENT_ID}/cover?coverVersion=${COVER_VERSION}`, undefined],
      ["delete", "delete", `events/${TEST_EVENT_ID}`, undefined],
    ] as const)(
      "answers 403 CANNOT_DECIDE_OWN_CASE to a %s %s of an event they organize",
      async (method, _name, path, body) => {
        prisma.event.findUnique.mockResolvedValue({
          id: TEST_EVENT_ID,
          suspendedAt: null,
          underReviewAt: new Date(),
          coverS3Key: "covers/e/c",
        } as never);
        prisma.eventAccess.findMany.mockResolvedValue([{ userId: TEST_USER_ID }] as never);

        const response = await request(httpServer)[method](adminPath(path)).set(authHeader()).send(body).expect(403);

        expectApiError(response.body, "CANNOT_DECIDE_OWN_CASE");
        expect(prisma.event.update).not.toHaveBeenCalled();
        expect(prisma.event.updateMany).not.toHaveBeenCalled();
        expect(prisma.event.delete).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["get", "the report", "", undefined],
      ["get", "its evidence", "/evidence", undefined],
      [
        "put",
        "its hold",
        "/hold",
        { until: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(), reason: "LEGAL", shown: NOT_HELD },
      ],
      ["delete", "its hold", `/hold?${SHOWN_HOLD_QUERY}`, undefined],
      ["put", "its authority report", "/authority-report", { reference: "NCMEC-123", shown: NEVER_REPORTED }],
    ] as const)(
      "answers 403 CANNOT_HANDLE_OWN_REPORT to a %s of %s when it is about them",
      async (method, _name, path, body) => {
        prisma.report.findUnique.mockResolvedValue(
          buildReportWithEvidence({
            reporterId: TEST_TARGET_USER_ID,
            reportedUserId: TEST_USER_ID,
            note: "A private note",
          }) as never,
        );

        const response = await request(httpServer)
          [method](adminPath(`reports/${TEST_REPORT_ID}${path}`))
          .set(authHeader())
          .send(body)
          .expect(403);

        expectApiError(response.body, "CANNOT_HANDLE_OWN_REPORT", { reportId: TEST_REPORT_ID });
        expect(JSON.stringify(response.body)).not.toContain(TEST_TARGET_USER_ID);
        expect(JSON.stringify(response.body)).not.toContain("A private note");
        expect(prisma.report.update).not.toHaveBeenCalled();
        expect(s3Service.getObjectStream).not.toHaveBeenCalled();
      },
    );

    it("lists a report about them apart, without who filed it or what they wrote", async () => {
      const createdAt = new Date("2026-06-10T12:00:00.000Z");
      prisma.report.findMany.mockResolvedValue([
        buildReportWithEvidence({
          reporterId: TEST_TARGET_USER_ID,
          reportedUserId: TEST_USER_ID,
          note: "A private note",
          createdAt,
        }),
      ] as never);

      const response = await request(httpServer).get(adminPath("reports")).set(authHeader()).expect(200);

      expect((response.body as { data: unknown }).data).toEqual({
        items: [],
        aboutCaller: [
          {
            id: TEST_REPORT_ID,
            status: "OPEN",
            createdAt: createdAt.toISOString(),
            removalDueAt: null,
            waitsForAnotherModerator: true,
          },
        ],
        nextCursor: null,
      });
    });
  });

  describe("memberless events", () => {
    it("deletes an event with no members and nothing pending, purging its photos through the normal purge", async () => {
      prisma.event.findMany.mockResolvedValue([{ id: TEST_EVENT_ID }] as never);
      prisma.$queryRaw.mockResolvedValue([{ underReviewAt: null }]);
      prisma.report.count.mockResolvedValue(0);
      prisma.eventAccess.count.mockResolvedValue(0);
      prisma.photo.findMany.mockResolvedValue([{ s3Key: "photos/u/e/p" }] as never);
      prisma.event.findUnique.mockResolvedValue({ coverS3Key: null } as never);
      prisma.event.deleteMany.mockResolvedValue({ count: 1 });
      s3Service.deleteObjects.mockImplementation((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] }));

      await expect(app.get(MemberlessEventPurgeService).run()).resolves.toEqual({
        memberlessEventsDeleted: 1,
        memberlessEventsKept: 0,
      });

      expect(prisma.event.deleteMany).toHaveBeenCalledWith({ where: { id: TEST_EVENT_ID } });
      // Evidence first: the purge asks for every reported object to be copied before it deletes.
      expect(evidence.preserveBeforeDelete).toHaveBeenCalledWith(["photos/u/e/p"]);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(expect.arrayContaining(["photos/u/e/p"]));
    });

    it("keeps one with an OPEN report", async () => {
      prisma.event.findMany.mockResolvedValue([{ id: TEST_EVENT_ID }] as never);
      prisma.$queryRaw.mockResolvedValue([{ underReviewAt: null }]);
      prisma.report.count.mockResolvedValue(2);

      await expect(app.get(MemberlessEventPurgeService).run()).resolves.toEqual({
        memberlessEventsDeleted: 0,
        memberlessEventsKept: 1,
      });
      expect(prisma.event.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe("POST /admin/users/:userId/unsuspend", () => {
    const targetId = "77777777-7777-7777-7777-777777777777";
    const suspendedAt = new Date("2026-12-01T00:00:00.000Z");
    const moderator = () => ({ ...buildUserWithDetails(), platformRole: "MODERATOR" }) as never;

    it("lifts the account's suspension and any its identity's tombstone carries", async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce(moderator())
        .mockResolvedValueOnce({ suspendedAt, providerSub: "google-oauth2|77" } as never);

      await request(httpServer)
        .post(adminPath(`users/${targetId}/unsuspend`))
        .set(authHeader())
        .send({ shown: { suspendedAt } })
        .expect(204);

      expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: targetId }, data: { suspendedAt: null } });
      expect(prisma.deletedProviderSub.updateMany).toHaveBeenCalledWith({
        where: { providerSubHash: hashProviderSub("google-oauth2|77"), suspendedAt: { not: null } },
        data: { suspendedAt: null },
      });
    });

    it("lifts the suspension a deleted account carries on its tombstone", async () => {
      prisma.user.findUnique.mockResolvedValueOnce(moderator()).mockResolvedValueOnce(null);
      prisma.deletedProviderSub.findFirst.mockResolvedValue({ suspendedAt: new Date(suspendedAt) } as never);

      await request(httpServer)
        .post(adminPath(`users/${targetId}/unsuspend`))
        .set(authHeader())
        .send({ shown: { suspendedAt } })
        .expect(204);

      expect(prisma.deletedProviderSub.updateMany).toHaveBeenCalledWith({
        where: { formerUserId: targetId },
        data: { suspendedAt: null },
      });
    });

    it("answers 404 for an id that was never an account", async () => {
      prisma.user.findUnique.mockResolvedValueOnce(moderator()).mockResolvedValueOnce(null);
      prisma.deletedProviderSub.findFirst.mockResolvedValue(null);
      prisma.deletedProviderSub.count.mockResolvedValue(0);

      await request(httpServer)
        .post(adminPath(`users/${targetId}/unsuspend`))
        .set(authHeader())
        .send({ shown: { suspendedAt } })
        .expect(404);
    });

    it("returns 400 without the suspension the page showed, lifting nothing", async () => {
      asModerator(prisma);

      for (const body of [undefined, {}, { shown: null }, { shown: {} }, { shown: { suspendedAt: "yesterday" } }]) {
        const response = await request(httpServer)
          .post(adminPath(`users/${targetId}/unsuspend`))
          .set(authHeader())
          .send(body)
          .expect(400);
        expectApiError(response.body, BAD_REQUEST_CODE);
      }
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.deletedProviderSub.updateMany).not.toHaveBeenCalled();
    });
  });

  describe("POST /admin/events/:eventId/suspend", () => {
    const suspend = (body?: object) =>
      request(httpServer)
        .post(adminPath(`events/${TEST_EVENT_ID}/suspend`))
        .set(authHeader())
        .send(body);

    /** Nobody is in it, and one report about it is all that keeps it. */
    const asLastKeptByItsReport = () => {
      asModerator(prisma);
      prisma.event.findUnique.mockResolvedValue({ ...buildEvent(), _count: { eventAccesses: 0 } } as never);
      prisma.report.findMany.mockImplementation(((args: { where: object }) =>
        Promise.resolve("reason" in args.where ? [{ id: TEST_REPORT_ID }] : [])) as never);
      withOpenReports(prisma, 1);
      prisma.report.updateMany.mockResolvedValue({ count: 1 });
      prisma.photo.count.mockResolvedValue(3);
    };

    it("suspends an event from a request with no body, as a report's page sends it", async () => {
      asModerator(prisma);
      prisma.event.findUnique.mockResolvedValue({ ...buildEvent(), _count: { eventAccesses: 1 } } as never);
      prisma.report.findMany.mockResolvedValue([]);
      prisma.report.updateMany.mockResolvedValue({ count: 0 });

      await suspend().expect(204);

      expect(prisma.event.update).toHaveBeenCalled();
    });

    it("answers 409 to it when the suspension would delete the event, and suspends once the page said so", async () => {
      asLastKeptByItsReport();

      const refused = await suspend().expect(409);
      expectApiError(refused.body, "CHANGED_SINCE_SHOWN");
      expect(prisma.event.update).not.toHaveBeenCalled();

      await suspend({ shown: { loss: { photos: 3, event: true } } }).expect(204);
      expect(prisma.event.update).toHaveBeenCalled();
    });

    it("returns 400 for a loss that can't be read, suspending nothing", async () => {
      asModerator(prisma);

      for (const shown of [null, {}, { loss: null }, { loss: { photos: -1, event: false } }]) {
        await suspend({ shown }).expect(400);
      }
      expect(prisma.event.update).not.toHaveBeenCalled();
    });
  });

  describe("PATCH /admin/events/:eventId", () => {
    const path = adminPath(`events/${TEST_EVENT_ID}`);

    it("returns 400, not 500, when title is null, writing nothing", async () => {
      asModerator(prisma);
      prisma.event.findUnique.mockResolvedValue({ id: TEST_EVENT_ID } as never);

      const response = await request(httpServer)
        .patch(path)
        .set(authHeader())
        .send({ title: null, shown: { title: "Summer BBQ" } })
        .expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.event.update).not.toHaveBeenCalled();
    });
  });

  it("lifts an event's review", async () => {
    asModerator(prisma);
    prisma.event.findUnique.mockResolvedValue({
      ...buildEvent({ underReviewAt: new Date(SHOWN_REVIEW.underReviewAt) }),
      _count: { eventAccesses: 1 },
    } as never);
    prisma.report.findMany.mockResolvedValue([]);
    prisma.eventAccess.findMany.mockResolvedValue([]);
    prisma.reportFormerOrganizer.findMany.mockResolvedValue([]);

    await request(httpServer)
      .post(adminPath(`events/${TEST_EVENT_ID}/lift-review`))
      .set(authHeader())
      .send({ shown: SHOWN_REVIEW })
      .expect(204);

    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: TEST_EVENT_ID },
      data: { underReviewAt: null },
    });
  });

  it.each([
    ["restore", { shown: undefined }],
    ["restore", { shown: { ...SHOWN_EVENT, suspendedAt: undefined } }],
    ["restore", { shown: { ...SHOWN_EVENT, underReviewAt: undefined } }],
    ["restore", { shown: { ...SHOWN_EVENT, loss: undefined } }],
    ["restore", { shown: { ...SHOWN_EVENT, newestEventReportAt: undefined } }],
    ["restore", { shown: { ...SHOWN_EVENT, loss: { photos: 1 } } }],
    ["restore", { shown: { ...SHOWN_EVENT, loss: { photos: -1, event: false } } }],
    ["lift-review", { shown: undefined }],
    ["lift-review", { shown: { ...SHOWN_REVIEW, underReviewAt: undefined } }],
    ["lift-review", { shown: { ...SHOWN_REVIEW, loss: undefined } }],
  ])("returns 400 for a %s that doesn't say all its page showed: %j", async (action, body) => {
    asModerator(prisma);

    await request(httpServer)
      .post(adminPath(`events/${TEST_EVENT_ID}/${action}`))
      .set(authHeader())
      .send(body)
      .expect(400);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // Each case is a valid dismissal but for what it changes, so the 400 can only come from that.
  const dismissal = (shown: object) => ({
    ...DISMISS_AS_PLATFORM,
    shown: { ...DISMISS_AS_PLATFORM.shown, ...shown },
  });

  it.each([
    ["DISMISS without what the page showed", { action: "DISMISS" }],
    ["DISMISS without its loss", dismissal({ loss: undefined })],
    ["DISMISS with a number alone", dismissal({ loss: 0 })],
    ["DISMISS with a negative number", dismissal({ loss: { photos: -1, event: false } })],
    ["DISMISS without a word on the event", dismissal({ loss: { photos: 1 } })],
    ["DISMISS without the newest report", dismissal({ newestTargetReportAt: undefined })],
    ["DISMISS with a newest report that is no date", dismissal({ newestTargetReportAt: "today" })],
    ["another action with a loss that can't be read", { action: "REMOVE_PHOTO", shown: { loss: "2" } }],
  ])("returns 400 for %s", async (_name, body) => {
    asModerator(prisma);

    await request(httpServer)
      .patch(adminPath(`reports/${TEST_REPORT_ID}`))
      .set(authHeader())
      .send(body)
      .expect(400);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
