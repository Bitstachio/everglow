import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { EventPlanService } from "src/plans/event-plan.service";
import { PrismaService } from "src/prisma/prisma.service";
import { EventLookupService } from "./event-lookup.service";
import type * as PlatformTeamMock from "../testing/platform-team.mock";

jest.mock("../platform-team", () =>
  jest.requireActual<typeof PlatformTeamMock>("../testing/platform-team.mock").platformTeamMock(),
);

// What the filters find is in test/db/event-lookup.db.spec.ts, on a real Postgres.
describe("EventLookupService", () => {
  const moderatorId = "11111111-1111-4111-8111-111111111111";
  const eventId = "22222222-2222-4222-8222-222222222222";
  const now = new Date("2026-06-10T12:00:00.000Z");
  const event = {
    id: eventId,
    date: now,
    title: "Lake weekend",
    description: "Bring a dish",
    planId: "plan",
    bonusStorageBytes: 0n,
    createdAt: now,
    galleryOpensAt: now,
    galleryClosesAt: null,
    _count: { eventAccesses: 1 },
  };
  const plan = { id: "plan", code: "FREE", memberLimit: 30, storageLimitBytes: null, galleryWindowOptions: [7] };
  const logger = { setContext: jest.fn(), info: jest.fn() };
  let prisma: DeepMockProxy<PrismaClient>;
  let service: EventLookupService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = mockDeep<PrismaClient>();
    // Nothing is about the moderator.
    prisma.report.findMany.mockResolvedValue([]);
    prisma.reportEvidence.findMany.mockResolvedValue([]);
    prisma.reportFormerOrganizer.findMany.mockResolvedValue([]);
    prisma.event.findMany.mockResolvedValue([event] as never);
    prisma.plan.findUnique.mockResolvedValue(plan as never);
    prisma.eventAccess.findMany.mockResolvedValue([]);
    prisma.staff.findMany.mockResolvedValue([]);
    (prisma.eventAccess.groupBy as jest.Mock).mockResolvedValue([]);
    (prisma.photo.groupBy as jest.Mock).mockResolvedValue([]);
    (prisma.report.groupBy as jest.Mock).mockResolvedValue([]);
    const plans = new EventPlanService(prisma as unknown as PrismaService);
    service = new EventLookupService(prisma as unknown as PrismaService, plans, logger as never);
  });

  describe("search", () => {
    it("logs who looked and what was shown, never the text they searched for", async () => {
      await service.search(moderatorId, { q: "Lake", galleryState: "OPEN" });

      expect(logger.info.mock.calls).toEqual([
        [
          {
            event: "event.listed",
            moderatorId,
            eventIds: [eventId],
            searchedBy: "title",
            status: undefined,
            galleryState: "OPEN",
            audit: true,
          },
          expect.any(String),
        ],
      ]);
      expect(JSON.stringify(logger.info.mock.calls).toLowerCase()).not.toContain("lake");
    });

    it("logs a search that found nothing too", async () => {
      prisma.event.findMany.mockResolvedValue([]);

      await expect(service.search(moderatorId, { q: eventId })).resolves.toEqual({ items: [], nextCursor: null });

      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "event.listed", eventIds: [], searchedBy: "id" }),
        expect.any(String),
      );
    });

    it("counts for the whole page at once, not for each event", async () => {
      const events = [1, 2, 3].map((n) => ({ ...event, id: eventId.replace(/.$/, String(n)) }));
      prisma.event.findMany.mockResolvedValue(events as never);

      await service.search(moderatorId, { limit: 3 });

      for (const query of [prisma.eventAccess.findMany, prisma.eventAccess.groupBy, prisma.photo.groupBy]) {
        expect(query).toHaveBeenCalledTimes(1);
      }
      expect(prisma.report.groupBy).toHaveBeenCalledTimes(1);
    });
  });

  it("logs who opened an event, and nothing of what it says", async () => {
    prisma.event.findUnique.mockResolvedValue(event as never);

    await service.open(moderatorId, eventId);

    expect(logger.info.mock.calls).toEqual([
      [{ event: "event.viewed", eventId, moderatorId, audit: true }, expect.any(String)],
    ]);
  });

  it("logs which members of an event were listed", async () => {
    const userId = "33333333-3333-4333-8333-333333333333";
    prisma.event.findUnique.mockResolvedValue(event as never);
    prisma.eventAccess.findMany.mockResolvedValue([
      { id: "a", createdAt: now, accessLevel: "VIEWER", user: { id: userId, details: { name: "Petra Lund" } } },
    ] as never);

    await service.listMembers(moderatorId, eventId, {});

    expect(logger.info.mock.calls).toEqual([
      [{ event: "event.members.listed", eventId, moderatorId, userIds: [userId], audit: true }, expect.any(String)],
    ]);
  });

  it("logs nothing for an event that doesn't exist", async () => {
    prisma.event.findUnique.mockResolvedValue(null);

    await expect(service.open(moderatorId, eventId)).rejects.toMatchObject({ status: 404 });
    await expect(service.listMembers(moderatorId, eventId, {})).rejects.toMatchObject({ status: 404 });

    expect(logger.info).not.toHaveBeenCalled();
  });
});
