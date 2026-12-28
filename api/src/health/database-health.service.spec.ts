import { PinoLogger } from "nestjs-pino";
import { PrismaService } from "src/prisma/prisma.service";
import { DATABASE_ANSWER_KEPT_MS, DATABASE_CHECK_TIMEOUT_MS, DatabaseHealthService } from "./database-health.service";

describe("DatabaseHealthService", () => {
  const down = new Error("connection refused");
  let queryRaw: jest.Mock;
  let logger: { setContext: jest.Mock; info: jest.Mock; error: jest.Mock };
  let service: DatabaseHealthService;

  beforeEach(() => {
    jest.useFakeTimers();
    queryRaw = jest.fn().mockResolvedValue([{ "?column?": 1 }]);
    logger = { setContext: jest.fn(), info: jest.fn(), error: jest.fn() };
    service = new DatabaseHealthService(
      { $queryRaw: queryRaw } as unknown as PrismaService,
      logger as unknown as PinoLogger,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /** Until the last answer is no longer given again. */
  const later = () => jest.advanceTimersByTimeAsync(DATABASE_ANSWER_KEPT_MS);

  it("says yes when the query is answered, and logs nothing", async () => {
    await expect(service.isAnswering()).resolves.toBe(true);

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it("says no when the query fails", async () => {
    queryRaw.mockRejectedValue(down);

    await expect(service.isAnswering()).resolves.toBe(false);
  });

  it("says no after the time limit when the query gets no answer", async () => {
    queryRaw.mockReturnValue(new Promise(() => undefined));
    const settled = jest.fn();
    void service.isAnswering().then(settled);

    await jest.advanceTimersByTimeAsync(DATABASE_CHECK_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith(false);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "database.check.failed", timedOut: true }),
      expect.any(String),
    );
  });

  it.each([
    ["yes", true],
    ["no", false],
  ])("gives a %s again for a few seconds, then asks the database anew", async (_answer, answers) => {
    if (!answers) queryRaw.mockRejectedValue(down);
    await service.isAnswering();

    await jest.advanceTimersByTimeAsync(DATABASE_ANSWER_KEPT_MS - 1);
    await expect(service.isAnswering()).resolves.toBe(answers);
    expect(queryRaw).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(1);
    await expect(service.isAnswering()).resolves.toBe(answers);
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it("sends one query for everyone who asks at the same moment", async () => {
    const answers = await Promise.all(Array.from({ length: 50 }, () => service.isAnswering()));

    expect(answers).toEqual(Array(50).fill(true));
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it("sends no second query while one still hangs, and asks again once it has ended", async () => {
    let fail = (_error: Error): void => undefined;
    queryRaw.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)));
    const ask = async () => {
      const answer = service.isAnswering();
      await jest.advanceTimersByTimeAsync(DATABASE_CHECK_TIMEOUT_MS);
      return answer;
    };

    await expect(ask()).resolves.toBe(false);
    await later();
    await expect(ask()).resolves.toBe(false);
    expect(queryRaw).toHaveBeenCalledTimes(1);

    fail(down);
    await later();
    await expect(ask()).resolves.toBe(true);
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it("logs an outage once when it starts and once when it is over", async () => {
    queryRaw.mockRejectedValue(down);
    for (let check = 0; check < 3; check++) {
      await service.isAnswering();
      await later();
    }
    queryRaw.mockResolvedValue([]);
    for (let check = 0; check < 3; check++) {
      await service.isAnswering();
      await later();
    }

    expect(logger.error.mock.calls).toEqual([
      [{ event: "database.check.failed", err: down, timedOut: false }, expect.any(String)],
    ]);
    expect(logger.info.mock.calls).toEqual([[{ event: "database.check.recovered" }, expect.any(String)]]);
  });
});
