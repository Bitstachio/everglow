import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { backgroundWorkDone } from "src/common/shutdown/background-work";
import { PrismaService } from "src/prisma/prisma.service";
import { JobRunRecorder } from "./job-run.recorder";
import { runScheduledJob } from "./run-scheduled-job";

/** One write, by the columns the statement fills. */
const COLUMNS = [
  "job",
  "day",
  "runs",
  "failures",
  "startedAt",
  "succeededAt",
  "failedAt",
  "switchedOffAt",
  "longestMs",
];

describe("JobRunRecorder", () => {
  let prisma: DeepMockProxy<PrismaClient>;
  let logger: { setContext: jest.Mock; info: jest.Mock; error: jest.Mock };
  let recorder: JobRunRecorder;

  const at = (time: string) => jest.setSystemTime(new Date(`2026-12-21T${time}.000Z`));
  const tick = async (run: () => Promise<object> = () => Promise.resolve({}), enabled = true) => {
    await runScheduledJob(logger as unknown as PinoLogger, {
      name: "Notification send",
      enabled,
      completedEvent: ALERT_EVENTS.NOTIFICATION_SEND_RUN_COMPLETED,
      failedEvent: ALERT_EVENTS.NOTIFICATION_SEND_RUN_FAILED,
      run,
    });
    await backgroundWorkDone();
  };
  const failing = () => Promise.reject(new Error("push service down"));
  /** The writes since the last call, without the columns that are null. */
  const written = () => {
    const writes = prisma.$executeRaw.mock.calls.map(([, ...values]) => values as unknown[]);
    prisma.$executeRaw.mockClear();
    return writes.map((values) =>
      Object.fromEntries(
        COLUMNS.map((column, i) => [column, values[i]] as const).filter(([, value]) => value !== null),
      ),
    );
  };

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask"] });
    at("10:00:00");
    prisma = mockDeep<PrismaClient>();
    prisma.$executeRaw.mockResolvedValue(1);
    logger = { setContext: jest.fn(), info: jest.fn(), error: jest.fn() };
    recorder = new JobRunRecorder(prisma as unknown as PrismaService, logger as unknown as PinoLogger);
    recorder.onModuleInit();
  });

  afterEach(async () => {
    await recorder.onApplicationShutdown();
    jest.useRealTimers();
  });

  it("writes the first run of each quarter of an hour, with the ones held since", async () => {
    await tick();
    expect(written()).toEqual([
      {
        job: "notification.send",
        day: "2026-12-21",
        runs: 1,
        failures: 0,
        startedAt: "2026-12-21T10:00:00.000Z",
        succeededAt: "2026-12-21T10:00:00.000Z",
        longestMs: 0,
      },
    ]);

    for (const time of ["10:01:00", "10:02:00", "10:14:00"]) {
      at(time);
      await tick();
    }
    expect(written()).toEqual([]);

    at("10:15:00");
    await tick();
    expect(written()).toMatchObject([{ runs: 4, failures: 0, succeededAt: "2026-12-21T10:15:00.000Z" }]);
  });

  it("writes a failure at once, together with the runs held before it", async () => {
    await tick();
    written();
    at("10:01:00");
    await tick();
    at("10:02:00");
    await tick(failing);

    expect(written()).toMatchObject([
      {
        runs: 2,
        failures: 1,
        startedAt: "2026-12-21T10:02:00.000Z",
        succeededAt: "2026-12-21T10:01:00.000Z",
        failedAt: "2026-12-21T10:02:00.000Z",
      },
    ]);
  });

  it("keeps the longest of the runs it holds", async () => {
    await tick();
    written();
    for (const seconds of [7, 30, 2]) {
      await tick(() => {
        jest.advanceTimersByTime(seconds * 1000);
        return Promise.resolve({});
      });
    }
    recorder.beforeApplicationShutdown();
    await backgroundWorkDone();

    expect(written()).toMatchObject([{ runs: 3, longestMs: 30_000 }]);
  });

  it("leaves a run that another instance did to that instance", async () => {
    await tick(() => Promise.resolve({ ranElsewhere: true }));
    jest.advanceTimersByTime(5 * 60_000);
    await backgroundWorkDone();

    expect(written()).toEqual([]);
  });

  it("writes that a job is switched off, as rarely as its runs", async () => {
    await tick(undefined, false);
    at("10:01:00");
    await tick(undefined, false);

    expect(written()).toEqual([
      { job: "notification.send", day: "2026-12-21", runs: 0, failures: 0, switchedOffAt: "2026-12-21T10:00:00.000Z" },
    ]);
  });

  it("writes the start of a run that is still going after a minute", async () => {
    let finish!: () => void;
    const running = tick(() => new Promise<object>((resolve) => (finish = () => resolve({}))));
    jest.advanceTimersByTime(59_000);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1_000);
    await new Promise((resolve) => setImmediate(resolve));

    expect(written()).toEqual([
      { job: "notification.send", day: "2026-12-21", runs: 0, failures: 0, startedAt: "2026-12-21T10:00:00.000Z" },
    ]);
    finish();
    await running;
  });

  it("writes the end of a run whose start was written, without waiting for the job's next tick", async () => {
    let finish!: () => void;
    const running = tick(() => new Promise<object>((resolve) => (finish = () => resolve({}))));
    jest.advanceTimersByTime(3 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    written();
    finish();
    await running;

    expect(written()).toMatchObject([
      { runs: 1, failures: 0, succeededAt: "2026-12-21T10:03:00.000Z", longestMs: 180_000 },
    ]);
  });

  it("counts a run on the Toronto day it started, and writes both days when it holds two", async () => {
    at("04:58:00");
    await tick();
    written();
    at("04:59:00");
    await tick(() => {
      at("04:59:59");
      return Promise.resolve({});
    });
    expect(written()).toEqual([]);
    at("05:00:00");
    await tick();

    expect(written()).toMatchObject([
      { day: "2026-12-20", runs: 1, startedAt: "2026-12-21T04:59:00.000Z", succeededAt: "2026-12-21T04:59:59.000Z" },
      { day: "2026-12-21", runs: 1, startedAt: "2026-12-21T05:00:00.000Z" },
    ]);
  });

  it("holds what it could not write for the job's next tick, and only logs it", async () => {
    prisma.$executeRaw.mockRejectedValueOnce(new Error("db down"));
    await tick(failing);

    expect(logger.error).toHaveBeenCalledWith(
      {
        err: expect.objectContaining({ message: "db down" }) as Error,
        event: "job_run.save_failed",
        job: "notification.send",
      },
      expect.any(String),
    );

    written();
    at("10:01:00");
    await tick();
    expect(written()).toMatchObject([{ runs: 2, failures: 1, failedAt: "2026-12-21T10:00:00.000Z" }]);
  });

  it("writes what it holds when the API stops, and then every run as it ends", async () => {
    await tick();
    at("10:01:00");
    await tick();
    written();

    recorder.beforeApplicationShutdown();
    await backgroundWorkDone();
    expect(written()).toMatchObject([{ runs: 1 }]);

    at("10:02:00");
    await tick();
    expect(written()).toMatchObject([{ runs: 1, startedAt: "2026-12-21T10:02:00.000Z" }]);
  });
});
