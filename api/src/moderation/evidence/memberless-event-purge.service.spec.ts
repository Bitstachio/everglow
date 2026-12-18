import { ConfigService } from "@nestjs/config";
import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { PrismaService } from "src/prisma/prisma.service";
import { MemberlessEventPurgeService } from "./memberless-event-purge.service";

describe("MemberlessEventPurgeService", () => {
  const eventId = "66666666-6666-6666-6666-666666666666";
  const photoKey = "photos/u/e/p";
  const coverKey = "event-covers/e/c";

  let prisma: DeepMockProxy<PrismaClient>;
  let photoPurgeService: { purgeObjects: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock };
  let service: MemberlessEventPurgeService;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    photoPurgeService = { purgeObjects: jest.fn().mockResolvedValue({}) };
    logger = { setContext: jest.fn(), info: jest.fn() };
    const config = { getOrThrow: jest.fn().mockReturnValue(50) };
    service = new MemberlessEventPurgeService(
      prisma as unknown as PrismaService,
      photoPurgeService as unknown as PhotoPurgeService,
      config as unknown as ConfigService,
      logger as unknown as PinoLogger,
    );
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    prisma.event.findMany.mockResolvedValue([{ id: eventId }] as never);
    // lockPendingModeration: not under review, no OPEN report.
    prisma.$queryRaw.mockResolvedValue([{ underReviewAt: null }]);
    prisma.report.count.mockResolvedValue(0);
    prisma.eventAccess.count.mockResolvedValue(0);
    prisma.photo.findMany.mockResolvedValue([{ s3Key: photoKey }] as never);
    prisma.event.findUnique.mockResolvedValue({ coverS3Key: coverKey } as never);
    prisma.event.deleteMany.mockResolvedValue({ count: 1 });
  });

  it("looks only at events with no members", async () => {
    await service.run();

    expect(prisma.event.findMany).toHaveBeenCalledWith({
      where: { eventAccesses: { none: {} } },
      orderBy: { createdAt: "asc" },
      take: 50,
      select: { id: true },
    });
  });

  it("deletes one with nothing pending, then purges its photos and cover through the normal purge", async () => {
    await expect(service.run()).resolves.toEqual({ memberlessEventsDeleted: 1, memberlessEventsKept: 0 });

    expect(prisma.event.deleteMany).toHaveBeenCalledWith({ where: { id: eventId } });
    // PhotoPurgeService copies every reported object to evidence before deleting it.
    expect(photoPurgeService.purgeObjects).toHaveBeenCalledWith([photoKey, coverKey], {
      event: "event.photos.purged",
      eventId,
    });
    expect(photoPurgeService.purgeObjects.mock.invocationCallOrder[0]).toBeGreaterThan(
      prisma.event.deleteMany.mock.invocationCallOrder[0],
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: "event.memberless.deleted", eventId, audit: true }),
      expect.any(String),
    );
  });

  it("keeps one with an OPEN report", async () => {
    prisma.report.count.mockResolvedValue(1);

    await expect(service.run()).resolves.toEqual({ memberlessEventsDeleted: 0, memberlessEventsKept: 1 });
    expect(prisma.event.deleteMany).not.toHaveBeenCalled();
    expect(photoPurgeService.purgeObjects).not.toHaveBeenCalled();
  });

  it("keeps one under review", async () => {
    prisma.$queryRaw.mockResolvedValue([{ underReviewAt: new Date() }]);

    await expect(service.run()).resolves.toEqual({ memberlessEventsDeleted: 0, memberlessEventsKept: 1 });
    expect(prisma.event.deleteMany).not.toHaveBeenCalled();
  });

  it("keeps one somebody joined in the meantime", async () => {
    prisma.eventAccess.count.mockResolvedValue(1);

    await expect(service.run()).resolves.toEqual({ memberlessEventsDeleted: 0, memberlessEventsKept: 1 });
    expect(prisma.event.deleteMany).not.toHaveBeenCalled();
  });

  it("counts an event deleted in the meantime as kept, and purges nothing", async () => {
    // The row is gone by the time it is locked, and nothing is left to delete.
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.event.deleteMany.mockResolvedValue({ count: 0 });

    await expect(service.run()).resolves.toEqual({ memberlessEventsDeleted: 0, memberlessEventsKept: 1 });
    expect(photoPurgeService.purgeObjects).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("reaches memberless events past the first batch when the oldest ones are still pending moderation", async () => {
    const freeEventId = "77777777-7777-7777-7777-777777777777";
    // The default batch is 50: that many older events are still pending, one newer event is free to go.
    const pendingIds = Array.from(
      { length: 50 },
      (_, index) => `00000000-0000-0000-0000-${String(index).padStart(12, "0")}`,
    );
    const events = [...pendingIds, freeEventId].map((id) => ({ id }));
    prisma.event.findMany.mockImplementation(((args: { take: number; skip?: number }) =>
      Promise.resolve(events.slice(args.skip ?? 0, (args.skip ?? 0) + args.take))) as never);
    prisma.report.count.mockImplementation(((args: { where: { eventId: string } }) =>
      Promise.resolve(pendingIds.includes(args.where.eventId) ? 1 : 0)) as never);

    await expect(service.run()).resolves.toEqual({ memberlessEventsDeleted: 1, memberlessEventsKept: 50 });
    expect(prisma.event.deleteMany).toHaveBeenCalledWith({ where: { id: freeEventId } });
  });

  it("deletes at most a batch per run, leaving the rest for the next run", async () => {
    // A full page of 50 events free to go, with more behind them.
    const free = Array.from({ length: 50 }, (_, index) => ({
      id: `11111111-1111-1111-1111-${String(index).padStart(12, "0")}`,
    }));
    prisma.event.findMany.mockResolvedValue(free as never);

    await expect(service.run()).resolves.toEqual({ memberlessEventsDeleted: 50, memberlessEventsKept: 0 });
    expect(prisma.event.findMany).toHaveBeenCalledTimes(1);
  });

  it("stops at a batch of deletes part way through a page, when the first page held a pending event", async () => {
    const pendingEventId = "00000000-0000-0000-0000-000000000000";
    let events = [
      { id: pendingEventId },
      ...Array.from({ length: 120 }, (_, index) => ({
        id: `11111111-1111-1111-1111-${String(index).padStart(12, "0")}`,
      })),
    ];
    prisma.event.findMany.mockImplementation(((args: { take: number; skip?: number }) =>
      Promise.resolve(events.slice(args.skip ?? 0, (args.skip ?? 0) + args.take))) as never);
    prisma.event.deleteMany.mockImplementation(((args: { where: { id: string } }) => {
      events = events.filter((event) => event.id !== args.where.id);
      return Promise.resolve({ count: 1 });
    }) as never);
    prisma.report.count.mockImplementation(((args: { where: { eventId: string } }) =>
      Promise.resolve(args.where.eventId === pendingEventId ? 1 : 0)) as never);

    await expect(service.run()).resolves.toEqual({ memberlessEventsDeleted: 50, memberlessEventsKept: 1 });
    expect(events).toHaveLength(71);
  });
});
