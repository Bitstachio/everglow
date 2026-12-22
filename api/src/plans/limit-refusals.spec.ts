import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import type { PinoLogger } from "nestjs-pino";
import { ApiException } from "src/common/errors/api.exception";
import { backgroundWorkDone } from "src/common/shutdown/background-work";
import type { PrismaService } from "src/prisma/prisma.service";
import { countRefusal } from "./limit-refusals";

describe("countRefusal", () => {
  const eventId = "e0000000-0000-4000-8000-000000000001";
  let prisma: DeepMockProxy<PrismaClient>;
  let logger: { error: jest.Mock };

  const count = (error: unknown, id: string | undefined = eventId) =>
    countRefusal(prisma as unknown as PrismaService, logger as unknown as PinoLogger, error, id);
  /** The values of each write, in order. */
  const written = () => prisma.$executeRaw.mock.calls.map(([, ...values]) => values as unknown[]);

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date("2026-12-22T04:30:00.000Z"), doNotFake: ["setImmediate", "nextTick"] });
    prisma = mockDeep<PrismaClient>();
    prisma.$executeRaw.mockResolvedValue(1);
    logger = { error: jest.fn() };
  });

  afterEach(() => jest.useRealTimers());

  it.each([
    [new ApiException("EVENT_MEMBER_LIMIT_REACHED", { limit: 30 }), "EVENT_MEMBERS"],
    [new ApiException("EVENT_STORAGE_LIMIT_REACHED"), "EVENT_STORAGE"],
  ])("counts %s for its event, on the day it is in Toronto", (error, limit) => {
    count(error);

    expect(written()).toEqual([["2026-12-21", limit, eventId]]);
  });

  it("counts the active-event limit without any id, even when given one", () => {
    count(new ApiException("ACTIVE_EVENT_LIMIT_REACHED", { limit: 2 }));

    expect(written()).toEqual([["2026-12-21", "ACTIVE_EVENTS"]]);
  });

  it.each([
    ["another refusal", new ApiException("EVENT_GALLERY_CLOSED")],
    ["a failure", new Error("connection reset")],
    ["something that is no error", undefined],
  ])("ignores %s", (_, error) => {
    count(error);

    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it("returns before the write has ended, and makes a stopping API wait for it", async () => {
    let finish!: (rows: number) => void;
    prisma.$executeRaw.mockReturnValue(new Promise<number>((resolve) => (finish = resolve)) as never);

    count(new ApiException("EVENT_STORAGE_LIMIT_REACHED"));
    let stopped = false;
    const stop = backgroundWorkDone().then(() => (stopped = true));
    await new Promise((resolve) => setImmediate(resolve));
    expect(stopped).toBe(false);

    finish(1);
    await stop;
    expect(stopped).toBe(true);
  });

  it.each([
    ["rejects", () => prisma.$executeRaw.mockRejectedValue(new Error("db down"))],
    [
      "throws at once",
      () =>
        prisma.$executeRaw.mockImplementation(() => {
          throw new Error("db down");
        }),
    ],
  ])("only logs a write that %s, and does not try it again", async (_, fail) => {
    fail();

    expect(() => count(new ApiException("EVENT_STORAGE_LIMIT_REACHED"))).not.toThrow();
    await backgroundWorkDone();
    await new Promise((resolve) => setImmediate(resolve));

    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      {
        err: expect.objectContaining({ message: "db down" }) as Error,
        event: "plan.limit_refusal.count_failed",
        limit: "EVENT_STORAGE",
        eventId,
      },
      expect.any(String),
    );
  });
});
