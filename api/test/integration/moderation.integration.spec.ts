import { INestApplication } from "@nestjs/common";
import { AccessLevel, PrismaClient, ReportReason, ReportStatus, ReportTargetType } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { encodeKeysetCursor } from "src/common/pagination/keyset-cursor";
import { DEFAULT_REPORT_DAILY_LIMIT, REPORT_NOTE_MAX_LENGTH } from "src/moderation/moderation.constants";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { expectApiError } from "./helpers/expect-api-error";
import { BAD_REQUEST_CODE, FORBIDDEN_CODE, NOT_FOUND_CODE } from "src/common/errors/http.errors";
import { TEST_TARGET_USER_ID, authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import {
  TEST_EVENT_ID,
  buildEvent,
  buildOrganizerAccess,
  buildParticipantAccess,
  buildTargetParticipantAccess,
  buildViewerAccess,
} from "./helpers/events.fixtures";
import {
  TEST_REPORT_ID,
  buildBlock,
  buildMemberReport,
  buildReport,
  expectedReportReceipt,
  expectedReportResponse,
} from "./helpers/moderation.fixtures";
import { TEST_PHOTO_ID, buildPhoto, withPhotoDerivatives } from "./helpers/photos.fixtures";
import { TEST_NOW, TEST_USER_ID, buildUserWithDetails } from "./helpers/users.fixtures";

const photoReportsPath = (photoId = TEST_PHOTO_ID) => `/${API_GLOBAL_PREFIX}/photos/${photoId}/reports`;
const memberReportsPath = (targetUserId = TEST_TARGET_USER_ID, eventId = TEST_EVENT_ID) =>
  `/${API_GLOBAL_PREFIX}/events/${eventId}/participants/${targetUserId}/reports`;
const eventReportsPath = (eventId = TEST_EVENT_ID) => `/${API_GLOBAL_PREFIX}/events/${eventId}/reports`;
const reportPath = (reportId = TEST_REPORT_ID) => `/${API_GLOBAL_PREFIX}/reports/${reportId}`;
const blocksPath = `/${API_GLOBAL_PREFIX}/users/me/blocks`;
const blockPath = (userId = TEST_TARGET_USER_ID) => `${blocksPath}/${userId}`;

type WrappedResponse<T> = {
  data: T;
  meta: { timestamp: string; path: string };
};

type ErrorResponse = {
  message?: string;
  meta: { timestamp: string; path: string };
};

type ReportBody = ReturnType<typeof expectedReportResponse>;
type ReceiptBody = ReturnType<typeof expectedReportReceipt>;
type ReportListBody = { items: ReportBody[]; nextCursor: string | null };
type BlockedUserBody = { userId: string; name: string | null; username: string | null };

describe("Moderation (integration)", () => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let evidence: Awaited<ReturnType<typeof createTestApp>>["evidence"];
  let httpServer: Server;
  const s3Service = { deleteObject: jest.fn(), deleteObjects: jest.fn() };

  type Access = ReturnType<typeof buildOrganizerAccess>;

  const eventWithAccess = (access: Access[]) => ({
    ...buildEvent(),
    eventAccesses: access,
    _count: { eventAccesses: 5 },
  });

  /** The target user's photo, loaded the way the report path loads it. */
  const photoWithAccess = (access: Access[], overrides: Parameters<typeof buildPhoto>[0] = {}) => ({
    ...buildPhoto({ addedById: TEST_TARGET_USER_ID, ...overrides }),
    event: { ...eventWithAccess(access), _count: { eventAccesses: 5 } },
  });

  const reportWithAccess = (access: Access[], overrides: Parameters<typeof buildReport>[0] = {}) => ({
    ...buildReport({ reporterId: "99999999-9999-4999-8999-999999999999", ...overrides }),
    event: eventWithAccess(access),
  });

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
    prisma.staff.findMany.mockResolvedValue([]);
    prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
    // Defaults: nothing reported or blocked yet, the photo is visible, the target is an ordinary member.
    prisma.report.findFirst.mockResolvedValue(null);
    prisma.report.groupBy.mockResolvedValue([]);
    prisma.report.count.mockResolvedValue(1);
    prisma.report.findMany.mockResolvedValue([]);
    prisma.userBlock.findMany.mockResolvedValue([]);
    prisma.photo.count.mockResolvedValue(1);
    prisma.eventAccess.findUnique.mockResolvedValue(buildTargetParticipantAccess());
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    s3Service.deleteObject.mockReset().mockResolvedValue(undefined);
    s3Service.deleteObjects.mockReset().mockResolvedValue({ deleted: [], failed: [] });
  });

  describe("POST /photos/:photoId/reports", () => {
    const payload = { reason: ReportReason.NUDITY_OR_SEXUAL, note: "Not okay for a family album" };

    it("returns 201 with the reporter's receipt, never the reporter, for a member of the event", async () => {
      const report = buildReport(payload);
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([buildViewerAccess()]) as never);
      prisma.report.createManyAndReturn.mockResolvedValue([report]);

      const response = await request(httpServer).post(photoReportsPath()).set(authHeader()).send(payload).expect(201);

      const body = response.body as WrappedResponse<ReceiptBody>;
      expect(body.data).toEqual(expectedReportReceipt(report));
      expect(Object.keys(body.data).sort()).toEqual(["createdAt", "id", "note", "reason", "status", "targetType"]);
      expect(body.data).not.toHaveProperty("reporterId");
      expect(body.meta.path).toBe(photoReportsPath());
      expect(prisma.report.createManyAndReturn).toHaveBeenCalledWith({
        data: [expect.objectContaining({ reporterId: TEST_USER_ID, photoId: TEST_PHOTO_ID, targetType: "PHOTO" })],
        skipDuplicates: true,
      });
    });

    it("returns 201 with the existing report, creating nothing, when the caller already has an OPEN one", async () => {
      const existing = buildReport({ reason: ReportReason.SPAM });
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([buildParticipantAccess()]) as never);
      // Their open report is what hides the photo from them by now.
      prisma.photo.count.mockResolvedValue(0);
      prisma.report.findFirst.mockResolvedValue(existing);

      const response = await request(httpServer).post(photoReportsPath()).set(authHeader()).send(payload).expect(201);

      const body = response.body as WrappedResponse<ReceiptBody>;
      expect(body.data).toEqual(expectedReportReceipt(existing));
      expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
    });

    it("never tells the reporter on a repeat that their report went to the platform", async () => {
      // Dismissed by an organizer as severe, or left 24 hours: the reporter isn't told (docs/moderation.md §13).
      const existing = buildReport({
        reason: ReportReason.NUDITY_OR_SEXUAL,
        queue: "PLATFORM",
        escalationReasons: ["SEVERE_REASON", "SEVERE_DISMISSED"],
        escalatedAt: TEST_NOW,
      });
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([buildParticipantAccess()]) as never);
      prisma.photo.count.mockResolvedValue(0);
      prisma.report.findFirst.mockResolvedValue(existing);

      const response = await request(httpServer).post(photoReportsPath()).set(authHeader()).send(payload).expect(201);

      const body = response.body as WrappedResponse<ReceiptBody>;
      expect(body.data).toEqual(expectedReportReceipt(existing));
      expect(JSON.stringify(body.data)).not.toContain("PLATFORM");
    });

    it.each([
      ["an unknown reason", { reason: "BORING" }],
      ["a missing reason", { note: "no reason given" }],
      ["a note over the length cap", { reason: ReportReason.OTHER, note: "x".repeat(REPORT_NOTE_MAX_LENGTH + 1) }],
      ["an unknown property", { reason: ReportReason.OTHER, reporterId: TEST_TARGET_USER_ID }],
    ])("returns 400 for %s", async (_label, body) => {
      await request(httpServer).post(photoReportsPath()).set(authHeader()).send(body).expect(400);

      expect(prisma.photo.findUnique).not.toHaveBeenCalled();
    });

    it("returns 429 REPORT_DAILY_LIMIT_REACHED for one report more than the day's limit in the event", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([buildViewerAccess()]) as never);
      prisma.report.createManyAndReturn.mockResolvedValue([buildReport()]);
      prisma.report.count.mockResolvedValue(DEFAULT_REPORT_DAILY_LIMIT + 1);

      const response = await request(httpServer)
        .post(photoReportsPath())
        .set(authHeader())
        .send({ reason: ReportReason.SPAM })
        .expect(429);

      expectApiError(response.body, "REPORT_DAILY_LIMIT_REACHED", { limit: DEFAULT_REPORT_DAILY_LIMIT });
      // The app would read it as "wait this many seconds"; the limit is a product rule (docs/rate-limiting.md).
      expect(response.headers["retry-after"]).toBeUndefined();
    });

    it("returns 400 when the photo id is not a UUID", async () => {
      await request(httpServer).post(photoReportsPath("not-a-uuid")).set(authHeader()).send(payload).expect(400);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).post(photoReportsPath()).send(payload).expect(401);
    });

    it("returns 403 when the caller is not a member of the photo's event", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([]) as never);

      const response = await request(httpServer).post(photoReportsPath()).set(authHeader()).send(payload).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, FORBIDDEN_CODE);
    });

    it("returns 403 when the caller has not completed onboarding", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([buildParticipantAccess()]) as never);

      await request(httpServer).post(photoReportsPath()).set(authHeader()).send(payload).expect(403);
    });

    it("returns 403 when the caller reports their own photo", async () => {
      prisma.photo.findUnique.mockResolvedValue(
        photoWithAccess([buildParticipantAccess()], { addedById: TEST_USER_ID }) as never,
      );

      const response = await request(httpServer).post(photoReportsPath()).set(authHeader()).send(payload).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "CANNOT_REPORT_SELF");
    });

    it("returns 404 when the photo does not exist", async () => {
      prisma.photo.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).post(photoReportsPath()).set(authHeader()).send(payload).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
    });

    it("returns 404 when the photo is hidden from the caller, as its read would", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([buildParticipantAccess()]) as never);
      prisma.photo.count.mockResolvedValue(0);

      await request(httpServer).post(photoReportsPath()).set(authHeader()).send(payload).expect(404);

      expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
    });
  });

  describe("POST /events/:eventId/reports (about the event itself)", () => {
    const payload = { reason: ReportReason.NUDITY_OR_SEXUAL, note: "The cover" };
    const buildEventReport = () =>
      buildReport({
        targetType: ReportTargetType.EVENT,
        photoId: null,
        reportedUserId: null,
        reason: payload.reason,
        note: payload.note,
      });

    it("returns 201 with the report for any member, naming no photo and no member", async () => {
      const report = buildEventReport();
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]));
      prisma.report.createManyAndReturn.mockResolvedValue([report]);

      const response = await request(httpServer).post(eventReportsPath()).set(authHeader()).send(payload).expect(201);

      const body = response.body as WrappedResponse<ReceiptBody>;
      expect(body.data).toEqual(expectedReportReceipt(report));
      expect(body.data.targetType).toBe("EVENT");
      expect(prisma.report.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [expect.objectContaining({ targetType: "EVENT", photoId: null, reportedUserId: null })],
        }),
      );
    });

    it("puts the event under review when this report reaches the threshold", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]));
      prisma.report.createManyAndReturn.mockResolvedValue([buildEventReport()]);
      prisma.report.findMany.mockResolvedValue(
        Array.from({ length: 3 }, (_, i) => ({
          id: `report-${i}`,
          reporterId: `reporter-${i}`,
          reason: ReportReason.SPAM,
        })) as never,
      );
      prisma.event.updateMany.mockResolvedValue({ count: 1 });

      await request(httpServer).post(eventReportsPath()).set(authHeader()).send(payload).expect(201);

      expect(prisma.event.updateMany).toHaveBeenCalledWith({
        where: { id: TEST_EVENT_ID, underReviewAt: null },
        data: { underReviewAt: expect.any(Date) as Date },
      });
    });

    it("returns 403 when the caller is not a member of the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([]));

      const response = await request(httpServer).post(eventReportsPath()).set(authHeader()).send(payload).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, FORBIDDEN_CODE);
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      await request(httpServer).post(eventReportsPath()).set(authHeader()).send(payload).expect(404);
    });

    it("returns 400 for an unknown reason", async () => {
      await request(httpServer).post(eventReportsPath()).set(authHeader()).send({ reason: "BORING" }).expect(400);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).post(eventReportsPath()).send(payload).expect(401);
    });

    it("keeps event reports out of the organizers' queue", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]));
      prisma.report.findMany.mockResolvedValue([]);

      await request(httpServer).get(eventReportsPath()).set(authHeader()).expect(200);

      const [args] = prisma.report.findMany.mock.calls[0];
      expect(JSON.stringify(args?.where)).toContain('"targetType":{"in":["PHOTO","MEMBER"]}');
    });

    it("returns 403 when an organizer tries to resolve a report about their event", async () => {
      prisma.report.findUnique.mockResolvedValue({
        ...buildEventReport(),
        event: eventWithAccess([buildOrganizerAccess()]),
      } as never);

      const response = await request(httpServer)
        .patch(`/${API_GLOBAL_PREFIX}/reports/${TEST_REPORT_ID}`)
        .set(authHeader())
        .send({ action: "DISMISS" })
        .expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, FORBIDDEN_CODE);
      expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
    });
  });

  describe("POST /events/:eventId/participants/:targetUserId/reports", () => {
    const payload = { reason: ReportReason.HARASSMENT };

    const targetIs = (accessLevel: AccessLevel, avatarS3Key: string | null = null) => {
      prisma.eventAccess.findUnique.mockResolvedValue({
        ...buildTargetParticipantAccess({ accessLevel }),
        user: { details: { avatarS3Key } },
      } as never);
      prisma.userDetails.findUnique.mockResolvedValue({ avatarS3Key } as never);
    };

    beforeEach(() => {
      // The membership, locked while the report is saved.
      prisma.$queryRaw.mockResolvedValue([{}]);
      targetIs(AccessLevel.PARTICIPANT);
    });

    it("returns 201 with the report for a member reporting another member", async () => {
      const report = buildMemberReport(payload);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]));
      prisma.report.createManyAndReturn.mockResolvedValue([report]);

      const response = await request(httpServer).post(memberReportsPath()).set(authHeader()).send(payload).expect(201);

      const body = response.body as WrappedResponse<ReceiptBody>;
      expect(body.data).toEqual(expectedReportReceipt(report));
      expect(body.data.targetType).toBe("MEMBER");
    });

    it("returns the receipt without the queue for a report about an organizer, which goes to the platform", async () => {
      const report = buildMemberReport({ ...payload, queue: "PLATFORM", escalationReasons: ["TARGET_IS_ORGANIZER"] });
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]));
      targetIs(AccessLevel.ORGANIZER);
      prisma.eventAccess.count.mockResolvedValue(2);
      prisma.report.createManyAndReturn.mockResolvedValue([report]);

      const response = await request(httpServer).post(memberReportsPath()).set(authHeader()).send(payload).expect(201);

      const body = response.body as WrappedResponse<ReceiptBody>;
      expect(body.data).toEqual(expectedReportReceipt(report));
      expect(body.data).not.toHaveProperty("queue");
      expect(body.data).not.toHaveProperty("reportedUserId");
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).post(memberReportsPath()).send(payload).expect(401);
    });

    it("returns 403 when the caller is not a member of the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([]));

      const response = await request(httpServer).post(memberReportsPath()).set(authHeader()).send(payload).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, FORBIDDEN_CODE);
    });

    it("returns 403 when the caller reports themselves", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]));

      const response = await request(httpServer)
        .post(memberReportsPath(TEST_USER_ID))
        .set(authHeader())
        .send(payload)
        .expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "CANNOT_REPORT_SELF");
    });

    it("returns 403 when the reported user is not a member of the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]));
      prisma.eventAccess.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).post(memberReportsPath()).set(authHeader()).send(payload).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "TARGET_NOT_A_MEMBER", { userId: TEST_TARGET_USER_ID, eventId: TEST_EVENT_ID });
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).post(memberReportsPath()).set(authHeader()).send(payload).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
    });

    it("returns 201 for the intimate-image reason on a member with a profile picture, and keeps the picture", async () => {
      const reason = ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE;
      const avatarS3Key = `avatars/${TEST_TARGET_USER_ID}/aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa`;
      const report = buildMemberReport({ reason, queue: "PLATFORM" });
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]));
      targetIs(AccessLevel.PARTICIPANT, avatarS3Key);
      prisma.report.updateManyAndReturn.mockResolvedValue([]);
      prisma.report.createManyAndReturn.mockResolvedValue([report]);

      const response = await request(httpServer)
        .post(memberReportsPath())
        .set(authHeader())
        .send({ reason })
        .expect(201);

      // The answer doesn't say that a picture was kept.
      expect((response.body as WrappedResponse<ReceiptBody>).data).toEqual(expectedReportReceipt(report));
      expect(evidence.writeSnapshot).toHaveBeenCalledWith(prisma, report.id, {
        objectS3Key: avatarS3Key,
        subjectUserId: TEST_TARGET_USER_ID,
      });
    });

    it("returns 400 for the intimate-image reason on a member without a profile picture, creating nothing", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]));

      const response = await request(httpServer)
        .post(memberReportsPath())
        .set(authHeader())
        .send({ reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE })
        .expect(400);

      const body = response.body as ErrorResponse;
      expectApiError(body, BAD_REQUEST_CODE);
      expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
    });

    it.each([
      ["eventId on the member route", memberReportsPath(TEST_TARGET_USER_ID, "not-a-uuid")],
      ["targetUserId on the member route", memberReportsPath("not-a-uuid")],
      ["eventId on the event route", eventReportsPath("not-a-uuid")],
    ])("returns 400 for a non-UUID %s", async (_label, path) => {
      await request(httpServer).post(path).set(authHeader()).send(payload).expect(400);

      expect(prisma.event.findUnique).not.toHaveBeenCalled();
      expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
    });
  });

  describe("GET /events/:eventId/reports", () => {
    it("tells organizers that a report closed, not why or by whom", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]));
      prisma.report.findMany.mockResolvedValue([
        buildReport({
          status: ReportStatus.DISMISSED,
          closedReason: "REPORTER_REMOVED",
          closedByRole: "ORGANIZER",
          resolvedById: TEST_USER_ID,
          resolvedAt: TEST_NOW,
        }),
      ]);

      const response = await request(httpServer).get(eventReportsPath()).set(authHeader()).expect(200);

      const [item] = (response.body as WrappedResponse<ReportListBody>).data.items;
      expect(item).toMatchObject({ status: "DISMISSED", resolvedAt: TEST_NOW.toISOString() });
      for (const field of ["reporterId", "closedReason", "closedByRole", "resolvedById"]) {
        expect(item).not.toHaveProperty(field);
      }
    });

    it("returns 200 with a page of reports for an organizer", async () => {
      const first = buildReport();
      const second = buildMemberReport({ id: "dddddddd-2222-4222-8333-dddddddddddd" });
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]));
      prisma.report.findMany.mockResolvedValue([first, second]);

      const response = await request(httpServer)
        .get(eventReportsPath())
        .query({ status: ReportStatus.OPEN, limit: 1 })
        .set(authHeader())
        .expect(200);

      const body = response.body as WrappedResponse<ReportListBody>;
      expect(body.data.items).toEqual([expectedReportResponse(first)]);
      expect(body.data.nextCursor).toBe(encodeKeysetCursor(first));
      expect(prisma.report.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{ eventId: TEST_EVENT_ID, OR: expect.any(Array) as unknown }, expect.anything()] },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 2,
        }),
      );
    });

    it("returns 400 for an unknown status", async () => {
      await request(httpServer).get(eventReportsPath()).query({ status: "PENDING" }).set(authHeader()).expect(400);
    });

    it("returns 400 for a malformed cursor", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]));

      const response = await request(httpServer)
        .get(eventReportsPath())
        .query({ cursor: "not-a-cursor" })
        .set(authHeader())
        .expect(400);

      const body = response.body as ErrorResponse;
      expectApiError(body, BAD_REQUEST_CODE);
      expect(prisma.report.findMany).not.toHaveBeenCalled();
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).get(eventReportsPath()).expect(401);
    });

    it.each([
      ["a participant", [buildParticipantAccess()]],
      ["a viewer", [buildViewerAccess()]],
    ])("returns 403 ORGANIZER_ONLY when the caller is %s", async (_label, access) => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess(access));

      const response = await request(httpServer).get(eventReportsPath()).set(authHeader()).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "ORGANIZER_ONLY", { action: "read", subject: "Report" });
      expect(prisma.report.findMany).not.toHaveBeenCalled();
    });

    it("returns the bare 403 when the caller is not a member", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([]));

      const response = await request(httpServer).get(eventReportsPath()).set(authHeader()).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, FORBIDDEN_CODE);
      expect(prisma.report.findMany).not.toHaveBeenCalled();
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      await request(httpServer).get(eventReportsPath()).set(authHeader()).expect(404);
    });
  });

  describe("PATCH /reports/:reportId", () => {
    const patch = (body: object) => request(httpServer).patch(reportPath()).set(authHeader()).send(body);
    const resolvedAs = (status: ReportStatus) =>
      buildReport({ status, resolvedById: TEST_USER_ID, resolvedAt: TEST_NOW });

    const setup = (
      report = reportWithAccess([buildOrganizerAccess()]),
      status: ReportStatus = ReportStatus.ACTIONED,
    ) => {
      prisma.report.findUnique.mockResolvedValue(report as never);
      prisma.photo.findUnique.mockResolvedValue(buildPhoto({ addedById: TEST_TARGET_USER_ID }));
      prisma.report.updateManyAndReturn.mockResolvedValue([resolvedAs(status)]);
      prisma.report.updateMany.mockResolvedValue({ count: 0 });
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      prisma.eventAccess.deleteMany.mockResolvedValue({ count: 1 });
    };

    it("REMOVE_PHOTO returns 200, deletes the photo and its object, and resolves the report as ACTIONED", async () => {
      setup();

      const response = await patch({ action: "REMOVE_PHOTO" }).expect(200);

      const body = response.body as WrappedResponse<ReportBody>;
      expect(body.data).toEqual(expectedReportResponse(resolvedAs(ReportStatus.ACTIONED)));
      expect(prisma.report.updateManyAndReturn).toHaveBeenCalledWith({
        where: { id: TEST_REPORT_ID, status: "OPEN", queue: "ORGANIZERS" },
        data: {
          status: "ACTIONED",
          closedReason: "PHOTO_REMOVED",
          closedByRole: "ORGANIZER",
          resolvedById: TEST_USER_ID,
          resolvedAt: expect.any(Date) as unknown,
        },
      });
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: TEST_PHOTO_ID } });
      expect(s3Service.deleteObjects).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(buildPhoto().s3Key));
      expect(prisma.eventAccess.deleteMany).not.toHaveBeenCalled();
    });

    it("REMOVE_MEMBER returns 200 and removes the reported member from the event", async () => {
      setup(reportWithAccess([buildOrganizerAccess()], { targetType: ReportTargetType.MEMBER, photoId: null }));

      await patch({ action: "REMOVE_MEMBER" }).expect(200);

      expect(prisma.eventAccess.deleteMany).toHaveBeenCalledWith({
        where: { eventId: TEST_EVENT_ID, userId: TEST_TARGET_USER_ID },
      });
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
    });

    it("REMOVE_MEMBER bans the member from rejoining the event", async () => {
      setup(reportWithAccess([buildOrganizerAccess()], { targetType: ReportTargetType.MEMBER, photoId: null }));

      await patch({ action: "REMOVE_MEMBER" }).expect(200);

      expect(prisma.eventBan.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: { eventId: TEST_EVENT_ID, userId: TEST_TARGET_USER_ID, bannedById: TEST_USER_ID },
        }),
      );
    });

    it("REMOVE_MEMBER with photos=DELETE deletes the member's other photos and purges their objects", async () => {
      setup(reportWithAccess([buildOrganizerAccess()], { targetType: ReportTargetType.MEMBER, photoId: null }));
      prisma.photo.findMany.mockResolvedValue([{ id: TEST_PHOTO_ID, s3Key: "photos/u/e/p", sizeBytes: 1000 }] as never);
      s3Service.deleteObjects.mockResolvedValue({ deleted: ["photos/u/e/p"], failed: [] });
      prisma.$queryRaw.mockResolvedValueOnce([
        {
          suspendedAt: null,
          underReviewAt: null,
          galleryOpensAt: new Date("2026-01-01T00:00:00.000Z"),
          galleryClosesAt: null,
          galleryClosedAt: null,
        },
      ]);

      await patch({ action: "REMOVE_MEMBER", photos: "DELETE" }).expect(200);

      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [TEST_PHOTO_ID] } } });
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives("photos/u/e/p"));
    });

    it("returns 400 for photos with any action other than REMOVE_MEMBER", async () => {
      const response = await patch({ action: "DISMISS", photos: "DELETE" }).expect(400);

      const body = response.body as ErrorResponse;
      expectApiError(body, BAD_REQUEST_CODE);
      expect(prisma.report.findUnique).not.toHaveBeenCalled();
    });

    it("DISMISS returns 200, resolves the report as DISMISSED, and removes nothing", async () => {
      setup(reportWithAccess([buildOrganizerAccess()]), ReportStatus.DISMISSED);

      const response = await patch({ action: "DISMISS" }).expect(200);

      const body = response.body as WrappedResponse<ReportBody>;
      expect(body.data.status).toBe("DISMISSED");
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      expect(prisma.eventAccess.deleteMany).not.toHaveBeenCalled();
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("DISMISS is refused with 409 when a report was filed after the newest one the screen showed", async () => {
      setup(reportWithAccess([buildOrganizerAccess()]), ReportStatus.DISMISSED);
      prisma.report.findFirst.mockResolvedValue({ createdAt: new Date(TEST_NOW.getTime() + 1) } as never);

      const response = await patch({
        action: "DISMISS",
        shown: { newestTargetReportAt: TEST_NOW.toISOString() },
      }).expect(409);

      expectApiError(response.body as ErrorResponse, "CHANGED_SINCE_SHOWN");
      // Nobody is named: an organizer never learns who filed a report.
      expect(response.body).toMatchObject({ lastChange: null });
      expect(prisma.report.updateMany).not.toHaveBeenCalled();
    });

    it("DISMISS goes through when the screen showed the newest report", async () => {
      setup(reportWithAccess([buildOrganizerAccess()]), ReportStatus.DISMISSED);
      prisma.report.findFirst.mockResolvedValue({ createdAt: TEST_NOW } as never);

      await patch({ action: "DISMISS", shown: { newestTargetReportAt: TEST_NOW.toISOString() } }).expect(200);
    });

    it.each([
      null,
      {},
      "yesterday",
      { newestTargetReportAt: null },
      { newestTargetReportAt: "yesterday" },
      { newestTargetReportAt: TEST_NOW.toISOString(), loss: null },
    ])("returns 400 for a DISMISS that showed %j", async (shown) => {
      await patch({ action: "DISMISS", shown }).expect(400);

      expect(prisma.report.findUnique).not.toHaveBeenCalled();
    });

    it.each([{ action: "DELETE" }, { status: "DISMISSED" }, {}, { action: "REMOVE_MEMBER", photos: "SOME" }])(
      "returns 400 for the body %j",
      async (body) => {
        await patch(body).expect(400);

        expect(prisma.report.findUnique).not.toHaveBeenCalled();
      },
    );

    it("returns 400 for REMOVE_PHOTO on a report about a member", async () => {
      setup(reportWithAccess([buildOrganizerAccess()], { targetType: ReportTargetType.MEMBER, photoId: null }));

      const response = await patch({ action: "REMOVE_PHOTO" }).expect(400);

      const body = response.body as ErrorResponse;
      expectApiError(body, BAD_REQUEST_CODE);
    });

    it("returns 422 for REMOVE_PHOTO when the photo is already gone", async () => {
      setup(reportWithAccess([buildOrganizerAccess()], { photoId: null }));

      const response = await patch({ action: "REMOVE_PHOTO" }).expect(422);

      const body = response.body as ErrorResponse;
      expectApiError(body, "REPORTED_PHOTO_GONE", { reportId: TEST_REPORT_ID });
      expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).patch(reportPath()).send({ action: "DISMISS" }).expect(401);
    });

    it("returns 403 when the caller is not an organizer of the report's event", async () => {
      setup(reportWithAccess([buildParticipantAccess()]));

      const response = await patch({ action: "DISMISS" }).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "ORGANIZER_ONLY", { action: "update", subject: "Report" });
    });

    it("returns 403 when an organizer resolves a report they filed, for instance before their promotion", async () => {
      setup(reportWithAccess([buildOrganizerAccess()], { reporterId: TEST_USER_ID }));

      const response = await patch({ action: "DISMISS" }).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "CANNOT_RESOLVE_OWN_REPORT", { reportId: TEST_REPORT_ID });
      expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
    });

    it("returns 404 when the report does not exist", async () => {
      prisma.report.findUnique.mockResolvedValue(null);

      const response = await patch({ action: "DISMISS" }).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
    });

    it("returns 409 and removes nothing when the report has already been resolved", async () => {
      setup(reportWithAccess([buildOrganizerAccess()], { status: ReportStatus.DISMISSED, resolvedAt: TEST_NOW }));
      prisma.report.updateManyAndReturn.mockResolvedValue([]);

      const response = await patch({ action: "REMOVE_PHOTO" }).expect(409);

      const body = response.body as ErrorResponse;
      expectApiError(body, "REPORT_ALREADY_RESOLVED", { reportId: TEST_REPORT_ID });
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("returns 409 REPORT_ALREADY_RESOLVED, not 422, for a second REMOVE_PHOTO once the first deleted the photo", async () => {
      // The first verdict deleted the photo, and the report's photoId was set to null with it.
      setup(
        reportWithAccess([buildOrganizerAccess()], {
          status: ReportStatus.ACTIONED,
          photoId: null,
          closedReason: "PHOTO_REMOVED",
          closedByRole: "ORGANIZER",
          resolvedById: TEST_USER_ID,
          resolvedAt: TEST_NOW,
        }),
      );
      prisma.photo.findUnique.mockResolvedValue(null);
      prisma.report.updateManyAndReturn.mockResolvedValue([]);

      const response = await patch({ action: "REMOVE_PHOTO" }).expect(409);

      const body = response.body as ErrorResponse;
      expectApiError(body, "REPORT_ALREADY_RESOLVED", { reportId: TEST_REPORT_ID });
    });

    it("returns 403 REPORT_ESCALATED for a report in the platform queue, changing nothing", async () => {
      setup(
        reportWithAccess([buildOrganizerAccess()], {
          queue: "PLATFORM",
          escalationReasons: ["ORGANIZER_TIMEOUT"],
          escalatedAt: TEST_NOW,
        }),
      );

      const response = await patch({ action: "REMOVE_PHOTO" }).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "REPORT_ESCALATED", { reportId: TEST_REPORT_ID });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it.each(["REMOVE_PHOTO", "REMOVE_MEMBER", "DISMISS"])(
      "returns 403 EVENT_SUSPENDED for %s in a suspended event",
      async (action) => {
        setup({
          ...reportWithAccess([buildOrganizerAccess()]),
          event: { ...eventWithAccess([buildOrganizerAccess()]), suspendedAt: TEST_NOW },
        });

        const response = await patch({ action }).expect(403);

        const body = response.body as ErrorResponse;
        expectApiError(body, "EVENT_SUSPENDED");
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
        expect(prisma.eventAccess.deleteMany).not.toHaveBeenCalled();
      },
    );

    it("returns 422 REPORTED_MEMBER_GONE for REMOVE_MEMBER when the reported account is deleted", async () => {
      // A deleted account leaves the report with no reported user.
      setup(
        reportWithAccess([buildOrganizerAccess()], {
          targetType: ReportTargetType.MEMBER,
          photoId: null,
          reportedUserId: null,
        }),
      );

      const response = await patch({ action: "REMOVE_MEMBER" }).expect(422);

      const body = response.body as ErrorResponse;
      expectApiError(body, "REPORTED_MEMBER_GONE", { reportId: TEST_REPORT_ID });
      expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
      expect(prisma.eventAccess.deleteMany).not.toHaveBeenCalled();
      expect(prisma.eventBan.upsert).not.toHaveBeenCalled();
    });

    it("returns 200 with the report still OPEN and in the platform queue when an organizer dismisses a severe report", async () => {
      const severe = { reason: ReportReason.NUDITY_OR_SEXUAL };
      setup(reportWithAccess([buildOrganizerAccess()], severe));
      prisma.$queryRaw.mockResolvedValue([
        {
          id: TEST_REPORT_ID,
          eventId: TEST_EVENT_ID,
          targetType: ReportTargetType.PHOTO,
          photoId: TEST_PHOTO_ID,
          reportedUserId: TEST_TARGET_USER_ID,
          reason: severe.reason,
        },
      ]);
      const moved = buildReport({
        ...severe,
        queue: "PLATFORM",
        escalationReasons: ["SEVERE_REASON", "SEVERE_DISMISSED"],
        escalatedAt: TEST_NOW,
      });
      prisma.report.findUniqueOrThrow.mockResolvedValue(moved);

      const response = await patch({ action: "DISMISS" }).expect(200);

      const body = response.body as WrappedResponse<ReportBody>;
      expect(body.data).toEqual(expectedReportResponse(moved));
      expect(body.data).toMatchObject({ status: "OPEN", queue: "PLATFORM", resolvedAt: null });
      expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
    });

    it("returns 400 when the report id is not a UUID", async () => {
      await request(httpServer)
        .patch(reportPath("not-a-uuid"))
        .set(authHeader())
        .send({ action: "DISMISS" })
        .expect(400);

      expect(prisma.report.findUnique).not.toHaveBeenCalled();
    });
  });

  describe("PUT /users/me/blocks/:userId", () => {
    beforeEach(() => {
      prisma.eventAccess.findFirst.mockResolvedValue(buildTargetParticipantAccess({ accessLevel: AccessLevel.VIEWER }));
      prisma.userBlock.createMany.mockResolvedValue({ count: 1 });
      prisma.userBlock.findUniqueOrThrow.mockResolvedValue(buildBlock());
    });

    it("returns 200 with the blocked user", async () => {
      const response = await request(httpServer).put(blockPath()).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<BlockedUserBody>;
      expect(body.data).toEqual({
        userId: TEST_TARGET_USER_ID,
        name: "Target User",
        username: "target",
      });
      expect(prisma.userBlock.createMany).toHaveBeenCalledWith({
        data: [{ blockerId: TEST_USER_ID, blockedId: TEST_TARGET_USER_ID }],
        skipDuplicates: true,
      });
    });

    it("returns 200 again, not a conflict, when the user is already blocked", async () => {
      prisma.userBlock.createMany.mockResolvedValue({ count: 0 });

      await request(httpServer).put(blockPath()).set(authHeader()).expect(200);
    });

    it("returns 400 when the user id is not a UUID", async () => {
      await request(httpServer).put(blockPath("someone")).set(authHeader()).expect(400);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).put(blockPath()).expect(401);
    });

    it("returns 403 when the caller blocks themselves", async () => {
      const response = await request(httpServer).put(blockPath(TEST_USER_ID)).set(authHeader()).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "CANNOT_BLOCK_SELF");
    });

    it("returns the same 404 for a user who shares no event with the caller as for one who does not exist", async () => {
      prisma.eventAccess.findFirst.mockResolvedValue(null);

      const response = await request(httpServer).put(blockPath()).set(authHeader()).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
      expect(prisma.userBlock.createMany).not.toHaveBeenCalled();
    });
  });

  describe("GET /users/me/blocks", () => {
    it("returns 200 with the users the caller has blocked", async () => {
      prisma.userBlock.findMany.mockResolvedValue([buildBlock()]);

      const response = await request(httpServer).get(blocksPath).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<{ items: BlockedUserBody[] }>;
      expect(body.data.items).toEqual([{ userId: TEST_TARGET_USER_ID, name: "Target User", username: "target" }]);
      expect(prisma.userBlock.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { blockerId: TEST_USER_ID } }),
      );
    });

    it("returns 200 with an empty items array when the caller has blocked nobody", async () => {
      prisma.userBlock.findMany.mockResolvedValue([]);

      const response = await request(httpServer).get(blocksPath).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<{ items: BlockedUserBody[] }>;
      expect(body.data).toEqual({ items: [] });
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).get(blocksPath).expect(401);
    });
  });

  describe("DELETE /users/me/blocks/:userId", () => {
    it("returns 204 and removes the caller's block", async () => {
      prisma.userBlock.deleteMany.mockResolvedValue({ count: 1 });

      await request(httpServer).delete(blockPath()).set(authHeader()).expect(204);

      expect(prisma.userBlock.deleteMany).toHaveBeenCalledWith({
        where: { blockerId: TEST_USER_ID, blockedId: TEST_TARGET_USER_ID },
      });
    });

    it("returns 204 when the user was not blocked", async () => {
      prisma.userBlock.deleteMany.mockResolvedValue({ count: 0 });

      await request(httpServer).delete(blockPath()).set(authHeader()).expect(204);
    });

    it("returns 400 when the user id is not a UUID", async () => {
      await request(httpServer).delete(blockPath("someone")).set(authHeader()).expect(400);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).delete(blockPath()).expect(401);
    });
  });
});
