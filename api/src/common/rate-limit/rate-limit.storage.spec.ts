import { ThrottlerStorageService } from "@nestjs/throttler";
import { PinoLogger } from "nestjs-pino";
import { PrismaService } from "src/prisma/prisma.service";
import { RateLimitStorage } from "./rate-limit.storage";

const HOUR_MS = 60 * 60_000;

describe("RateLimitStorage", () => {
  const prisma = { $queryRaw: jest.fn(), $executeRaw: jest.fn() };
  const logger = { setContext: jest.fn(), warn: jest.fn() };
  let memory: ThrottlerStorageService;
  let storage: RateLimitStorage;

  const hit = (tier: string) => storage.increment("key", 60_000, 2, 60_000, tier);

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: new Date("2026-06-10T12:00:00.000Z") });
    prisma.$queryRaw.mockResolvedValue([{ hits: 1, secondsLeft: 60 }]);
    prisma.$executeRaw.mockResolvedValue(0);
    memory = new ThrottlerStorageService();
    storage = new RateLimitStorage(prisma as unknown as PrismaService, logger as unknown as PinoLogger, memory);
  });

  afterEach(() => {
    storage.onApplicationShutdown();
    jest.useRealTimers();
  });

  it.each(["sensitive", "uploads"])("counts the %s tier in the database, across copies", async (tier) => {
    await expect(hit(tier)).resolves.toEqual({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    expect(memory.storage.size).toBe(0);
  });

  it.each(["default", "lookup"])("counts the %s tier in memory, without a query", async (tier) => {
    await expect(hit(tier)).resolves.toMatchObject({ totalHits: 1, isBlocked: false });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("blocks past the limit and says how long the block lasts", async () => {
    prisma.$queryRaw.mockResolvedValue([{ hits: 3, secondsLeft: 42 }]);

    await expect(hit("sensitive")).resolves.toMatchObject({ isBlocked: true, timeToBlockExpire: 42 });
  });

  it("keeps limiting, in memory, when the database cannot count", async () => {
    prisma.$queryRaw.mockRejectedValue(new Error("connection lost"));

    const hits = [await hit("sensitive"), await hit("sensitive"), await hit("sensitive")];

    expect(hits.map(({ isBlocked }) => isBlocked)).toEqual([false, false, true]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: "rate_limit.shared_count_failed" }),
      expect.any(String),
    );
  });

  it("deletes expired counters at most once an hour", async () => {
    await hit("sensitive");
    await hit("sensitive");
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(HOUR_MS);
    await hit("sensitive");
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
  });

  it("does not fail a request when deleting expired counters fails", async () => {
    prisma.$executeRaw.mockRejectedValue(new Error("connection lost"));

    await expect(hit("sensitive")).resolves.toMatchObject({ totalHits: 1 });
    await Promise.resolve();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: "rate_limit.sweep_failed" }),
      expect.any(String),
    );
  });
});
