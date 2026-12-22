import { INestApplication } from "@nestjs/common";
import { SchedulerRegistry } from "@nestjs/schedule";
import { PlatformRole, PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { expectApiError } from "./helpers/expect-api-error";
import { buildFreePlan } from "./helpers/plans.fixtures";
import { buildUserWithDetails } from "./helpers/users.fixtures";

const PATHS = ["overview", "growth", "events", "plans", "safety"].map(
  (screen) => `/${API_GLOBAL_PREFIX}/admin/metrics/${screen}`,
);

// Only the date stands still, so that the days below never get too old to ask about. Requests need the real timers.
const REAL_TIMERS = [
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "setImmediate",
  "clearImmediate",
  "nextTick",
  "queueMicrotask",
  "hrtime",
  "performance",
] as const;

// What the numbers are is for the service specs and test/db; who gets here, for test/db/access-matrix.
describe.each(PATHS)("GET %s (integration)", (path) => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let httpServer: Server;

  beforeAll(async () => {
    jest.useFakeTimers({ now: new Date("2026-12-21T20:00:00.000Z"), doNotFake: [...REAL_TIMERS] });
    ({ app, prisma } = await createTestApp());
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
    jest.useRealTimers();
  });

  beforeEach(() => {
    mockReset(prisma);
    prisma.user.findUnique.mockResolvedValue({ ...buildUserWithDetails(), platformRole: PlatformRole.MODERATOR });
    prisma.dailyTotals.findFirst.mockResolvedValue(null);
    prisma.dailyTotals.findMany.mockResolvedValue([]);
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.plan.findFirst.mockResolvedValue(buildFreePlan());
    prisma.event.findMany.mockResolvedValue([]);
    prisma.eventAccess.groupBy.mockResolvedValue([] as never);
    prisma.event.groupBy.mockResolvedValue([] as never);
    prisma.limitRefusalDay.groupBy.mockResolvedValue([] as never);
    prisma.report.groupBy.mockResolvedValue([] as never);
    prisma.report.findMany.mockResolvedValue([]);
    prisma.report.count.mockResolvedValue(0);
    prisma.reportEvidence.findMany.mockResolvedValue([]);
    prisma.reportFormerOrganizer.findMany.mockResolvedValue([]);
  });

  it("answers for the days asked for, both ends included", async () => {
    const response = await request(httpServer)
      .get(path)
      .query({ from: "2026-01-01", to: "2026-01-07" })
      .set(authHeader())
      .expect(200);

    const { data } = response.body as { data: { range: object; days: { day: string }[] } };
    expect(data.range).toEqual({
      from: "2026-01-01",
      to: "2026-01-07",
      days: 7,
      previousFrom: "2025-12-25",
      previousTo: "2025-12-31",
      timeZone: "America/Toronto",
      collectedFrom: null,
      daysCounted: 0,
    });
    expect(data.days.map(({ day }) => day)).toEqual([
      "2026-01-01",
      "2026-01-02",
      "2026-01-03",
      "2026-01-04",
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
    ]);
  });

  it("answers for the last 30 days when none are asked for", async () => {
    const response = await request(httpServer).get(path).set(authHeader()).expect(200);

    expect((response.body as { data: { days: unknown[] } }).data.days).toHaveLength(30);
  });

  it.each([
    ["a word", { from: "yesterday" }],
    ["a time", { to: "2026-01-07T00:00:00Z" }],
    ["a day the calendar doesn't have", { from: "2026-02-30", to: "2026-03-01" }],
    ["91 days", { from: "2026-01-01", to: "2026-04-01" }],
    ["a day that isn't over", { to: "2099-01-01" }],
    ["two values", { from: ["2026-01-01", "2026-01-02"] }],
  ])("refuses %s with a 400, before reading any number", async (_, query) => {
    const response = await request(httpServer).get(path).query(query).set(authHeader()).expect(400);

    expectApiError(response.body, "BAD_REQUEST");
    expect(prisma.dailyTotals.findMany).not.toHaveBeenCalled();
  });

  it("answers 403 PLATFORM_MODERATOR_ONLY to an account with no role", async () => {
    prisma.user.findUnique.mockResolvedValue(buildUserWithDetails() as never);

    const response = await request(httpServer).get(path).set(authHeader()).expect(403);

    expectApiError(response.body, "PLATFORM_MODERATOR_ONLY");
  });
});

describe("GET /admin/metrics/app-health (integration)", () => {
  const path = `/${API_GLOBAL_PREFIX}/admin/metrics/app-health`;
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let httpServer: Server;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(() => app.close());

  beforeEach(() => {
    mockReset(prisma);
    prisma.user.findUnique.mockResolvedValue({ ...buildUserWithDetails(), platformRole: PlatformRole.MODERATOR });
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.notificationDelivery.groupBy.mockResolvedValue([] as never);
    prisma.user.count.mockResolvedValue(0);
    prisma.reportEvidence.count.mockResolvedValue(0);
    prisma.notification.count.mockResolvedValue(0);
  });

  it("lists every scheduled job, also when nothing is recorded yet", async () => {
    const response = await request(httpServer).get(path).set(authHeader()).expect(200);

    const { data } = response.body as { data: { jobs: { job: string; status: string }[]; stuck: object } };
    expect(data.jobs.map(({ job }) => job)).toEqual([...app.get(SchedulerRegistry).getCronJobs().keys()].sort());
    expect(new Set(data.jobs.map(({ status }) => status))).toEqual(new Set(["NOT_SEEN"]));
    expect(data.stuck).toEqual({ accountDeletions: 0, evidenceCopies: 0, notifications: 0 });
  });

  it("answers 403 PLATFORM_MODERATOR_ONLY to an account with no role", async () => {
    prisma.user.findUnique.mockResolvedValue(buildUserWithDetails() as never);

    const response = await request(httpServer).get(path).set(authHeader()).expect(403);

    expectApiError(response.body, "PLATFORM_MODERATOR_ONLY");
  });
});
