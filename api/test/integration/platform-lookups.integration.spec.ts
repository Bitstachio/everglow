import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { BAD_REQUEST_CODE } from "src/common/errors/http.errors";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { TEST_TARGET_USER_ID, authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { expectApiError } from "./helpers/expect-api-error";
import { TEST_EVENT_ID, buildEvent } from "./helpers/events.fixtures";
import { TEST_BLOCK_ID, asModerator, withOpenReports } from "./helpers/moderation.fixtures";
import { buildFreePlan } from "./helpers/plans.fixtures";
import { TEST_NOW, TEST_USER_ID, buildUserWithDetails } from "./helpers/users.fixtures";

// Who may ask is in test/db/access-matrix; what a search finds is in the lookup suites of test/db.
describe("Platform lookups (integration)", () => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let httpServer: Server;

  const get = (path: string, query: Record<string, string> = {}) =>
    request(httpServer).get(`/${API_GLOBAL_PREFIX}/admin/${path}`).query(query).set(authHeader());

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    mockReset(prisma);
    asModerator(prisma);
    prisma.user.findMany.mockResolvedValue([]);
  });

  describe("GET /admin/users", () => {
    it("answers with exactly the contract, and nothing else of the account", async () => {
      prisma.user.findMany.mockResolvedValue([buildUserWithDetails({ id: TEST_TARGET_USER_ID })] as never);
      (prisma.eventAccess.groupBy as jest.Mock).mockResolvedValue([
        { userId: TEST_TARGET_USER_ID, _count: { _all: 4 } },
      ]);
      (prisma.report.groupBy as jest.Mock).mockResolvedValue([
        { reportedUserId: TEST_TARGET_USER_ID, _count: { _all: 3 } },
      ]);

      const response = await get("users", { q: "jane", status: "ACTIVE" }).expect(200);

      expect((response.body as { data: unknown }).data).toEqual({
        items: [
          {
            id: TEST_TARGET_USER_ID,
            name: "Jane Doe",
            username: "jane.doe",
            createdAt: TEST_NOW.toISOString(),
            suspendedAt: null,
            deletionStartedAt: null,
            eventCount: 4,
            reportsReceivedCount: 3,
          },
        ],
        nextCursor: null,
      });
    });

    it.each([
      ["a blank search", { q: " " }],
      ["a control character", { q: "a\u0000" }],
      ["a search longer than any username or id", { q: "a".repeat(51) }],
      ["an unknown status", { status: "BANNED" }],
      ["a page over the limit", { limit: "101" }],
    ])("refuses %s with 400, before it looks", async (_what, query) => {
      const response = await get("users", query as Record<string, string>).expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });
  });

  describe("GET /admin/users/:userId", () => {
    it("answers with exactly the contract", async () => {
      const joinedAt = new Date("2026-06-11T12:00:00.000Z");
      const event = buildEvent({ title: "Lake weekend", galleryClosedAt: TEST_NOW });
      prisma.eventAccess.findMany.mockResolvedValue([
        { id: TEST_BLOCK_ID, createdAt: joinedAt, accessLevel: "PARTICIPANT", event },
      ] as never);
      (prisma.eventAccess.groupBy as jest.Mock).mockResolvedValue([
        { userId: TEST_TARGET_USER_ID, _count: { _all: 1 } },
      ]);
      (prisma.report.groupBy as jest.Mock).mockResolvedValue([{ status: "ACTIONED", _count: { _all: 2 } }]);
      prisma.userBlock.count.mockResolvedValue(3);
      prisma.eventBan.count.mockResolvedValue(1);
      prisma.eventBan.findMany.mockResolvedValue([{ createdAt: TEST_NOW, event }] as never);

      const response = await get(`users/${TEST_TARGET_USER_ID}`).expect(200);

      const none = { total: 0, open: 0, upheld: 0, dismissed: 0 };
      expect((response.body as { data: unknown }).data).toEqual({
        id: TEST_USER_ID,
        name: "Jane Doe",
        username: "jane.doe",
        createdAt: TEST_NOW.toISOString(),
        suspendedAt: null,
        deletionStartedAt: null,
        termsAcceptedAt: TEST_NOW.toISOString(),
        pictureVersion: null,
        eventCount: 1,
        reportsReceived: { ...none, total: 2, upheld: 2 },
        reportsFiled: none,
        blocksMade: 3,
        blocksReceived: 3,
        eventBanCount: 1,
        eventBans: [{ eventId: event.id, title: "Lake weekend", bannedAt: TEST_NOW.toISOString() }],
        events: {
          items: [
            {
              eventId: event.id,
              title: "Lake weekend",
              status: "ACTIVE",
              galleryState: "CLOSED",
              accessLevel: "PARTICIPANT",
              joinedAt: joinedAt.toISOString(),
            },
          ],
          nextCursor: null,
        },
      });
    });

    it.each(["users/not-a-uuid", "users/not-a-uuid/events", `users/${TEST_TARGET_USER_ID}/events?cursor=x`])(
      "refuses %s with 400",
      async (path) => {
        const response = await get(path).expect(400);

        expectApiError(response.body, BAD_REQUEST_CODE);
      },
    );
  });

  describe("GET /admin/events", () => {
    it("answers with exactly the contract, and nothing else of the event", async () => {
      const event = buildEvent({
        description: "Bring a dish",
        coverS3Key: "event-covers/e/c",
        bonusStorageBytes: 1024n,
        galleryClosedAt: TEST_NOW,
      });
      prisma.event.findMany.mockResolvedValue([event]);
      prisma.plan.findUnique.mockResolvedValue(buildFreePlan());
      (prisma.eventAccess.groupBy as jest.Mock).mockResolvedValue([{ eventId: event.id, _count: { _all: 28 } }]);
      (prisma.photo.groupBy as jest.Mock).mockResolvedValue([{ eventId: event.id, _sum: { sizeBytes: 2048 } }]);
      (prisma.report.groupBy as jest.Mock).mockResolvedValue([{ eventId: event.id, _count: { _all: 2 } }]);
      prisma.eventAccess.findMany.mockResolvedValue([{ eventId: event.id, user: buildUserWithDetails() }] as never);

      const response = await get("events", { q: "test", status: "ACTIVE", galleryState: "CLOSED" }).expect(200);

      expect((response.body as { data: unknown }).data).toEqual({
        items: [
          {
            id: event.id,
            title: event.title,
            createdAt: event.createdAt.toISOString(),
            status: "ACTIVE",
            underReviewAt: null,
            suspendedAt: null,
            galleryState: "CLOSED",
            galleryOpensAt: event.galleryOpensAt.toISOString(),
            galleryClosesAt: event.galleryClosesAt?.toISOString() ?? null,
            timezone: event.timezone,
            plan: "FREE",
            limits: { members: 30, storageBytes: String(3 * 1024 ** 3 + 1024) },
            usage: { members: 28, storageBytes: "2048" },
            organizer: { userId: TEST_USER_ID, name: "Jane Doe", username: "jane.doe" },
            openReportCount: 2,
          },
        ],
        nextCursor: null,
      });
    });

    it.each([
      ["a blank search", { q: " " }],
      ["a search longer than any title", { q: "a".repeat(101) }],
      ["an unknown status", { status: "OPEN" }],
      ["an unknown gallery state", { galleryState: "ACTIVE" }],
    ])("refuses %s with 400, before it looks", async (_what, query) => {
      const response = await get("events", query as Record<string, string>).expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.event.findMany).not.toHaveBeenCalled();
    });
  });

  describe("GET /admin/events/:eventId", () => {
    it("answers with exactly the contract", async () => {
      const event = buildEvent({ underReviewAt: TEST_NOW, galleryClosedAt: TEST_NOW });
      const member = { id: TEST_BLOCK_ID, createdAt: TEST_NOW, accessLevel: "ORGANIZER", user: buildUserWithDetails() };
      // Its gallery is closed, so the photos only the review keeps go with either decision.
      prisma.event.findUnique.mockResolvedValue({ ...event, _count: { eventAccesses: 1 } } as never);
      withOpenReports(prisma, 2);
      prisma.report.findMany.mockResolvedValue([]);
      prisma.photo.count.mockResolvedValue(3);
      prisma.plan.findUnique.mockResolvedValue(buildFreePlan());
      (prisma.eventAccess.groupBy as jest.Mock).mockResolvedValue([{ eventId: event.id, _count: { _all: 1 } }]);
      (prisma.photo.groupBy as jest.Mock).mockResolvedValue([]);
      (prisma.report.groupBy as jest.Mock).mockResolvedValue([{ queue: "PLATFORM", _count: { _all: 2 } }]);
      prisma.report.findFirst.mockResolvedValue({ createdAt: TEST_NOW } as never);
      // The one who asks organizes none.
      prisma.eventAccess.findMany.mockImplementation(((args: { where: object }) =>
        Promise.resolve("userId" in args.where ? [] : [member])) as never);

      const response = await get(`events/${event.id}`).expect(200);

      const expectedMember = {
        userId: TEST_USER_ID,
        name: "Jane Doe",
        username: "jane.doe",
        accessLevel: "ORGANIZER",
        joinedAt: TEST_NOW.toISOString(),
        suspendedAt: null,
        deletionStartedAt: null,
      };
      expect((response.body as { data: unknown }).data).toEqual({
        id: event.id,
        title: event.title,
        createdAt: event.createdAt.toISOString(),
        status: "UNDER_REVIEW",
        underReviewAt: TEST_NOW.toISOString(),
        suspendedAt: null,
        galleryState: "CLOSED",
        galleryOpensAt: event.galleryOpensAt.toISOString(),
        galleryClosesAt: event.galleryClosesAt?.toISOString() ?? null,
        galleryClosedAt: TEST_NOW.toISOString(),
        galleryClosesAtOnceRestored: null,
        galleryWindowDays: event.galleryWindowDays,
        deactivatedAt: null,
        coverVersion: null,
        lossIfRestored: { photos: 3, event: false },
        lossIfReviewEnds: { photos: 3, event: false },
        lossIfSuspended: { photos: 0, event: false },
        newestEventReportAt: TEST_NOW.toISOString(),
        date: event.date.toISOString().slice(0, 10),
        timezone: event.timezone,
        plan: "FREE",
        limits: { members: 30, storageBytes: String(3 * 1024 ** 3) },
        usage: { members: 1, storageBytes: "0" },
        openReports: { organizers: 0, platform: 2 },
        organizers: [expectedMember],
        members: { items: [expectedMember], nextCursor: null },
      });
    });

    it.each(["events/not-a-uuid", "events/not-a-uuid/members", `events/${TEST_EVENT_ID}/members?limit=101`])(
      "refuses %s with 400",
      async (path) => {
        const response = await get(path).expect(400);

        expectApiError(response.body, BAD_REQUEST_CODE);
      },
    );
  });
});
