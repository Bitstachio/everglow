/**
 * How scheduled jobs did, kept per day in a real Postgres: several instances
 * adding to the same row at once, few writes from a job that ticks every
 * minute, and nothing lost when the API stops. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * Its jobs have names of their own, so rows of real jobs are left alone.
 */
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { PrismaPg } from "@prisma/adapter-pg";
import { PinoLogger } from "nestjs-pino";
import { PrismaClient } from "generated/prisma/client";
import { JobRunRecorder } from "src/common/scheduling/job-run.recorder";
import { runScheduledJob } from "src/common/scheduling/run-scheduled-job";
import { SchedulingModule } from "src/common/scheduling/scheduling.module";
import { backgroundWorkDone } from "src/common/shutdown/background-work";
import { PrismaModule } from "src/prisma/prisma.module";
import { dbUrl, describeDbSuite, newClient, quietLogger } from "./helpers";

const MINUTE = 60_000;
const JOB = "dbtest.jobs";

const tick = (run: () => Promise<object> = () => Promise.resolve({}), enabled = true) =>
  runScheduledJob(quietLogger() as never, {
    name: "Db test",
    enabled,
    completedEvent: `${JOB}.run_completed` as never,
    failedEvent: `${JOB}.run_failed` as never,
    run,
  });

describeDbSuite("job runs")("job runs against Postgres", () => {
  const db = newClient();
  const rows = async () => {
    await backgroundWorkDone();
    return db.jobRunDay.findMany({ where: { job: JOB }, orderBy: { day: "asc" } });
  };

  beforeEach(() => db.jobRunDay.deleteMany({ where: { job: JOB } }));

  afterAll(async () => {
    await db.jobRunDay.deleteMany({ where: { job: JOB } });
    await db.$disconnect();
  });

  it("adds up what several instances write to the same day at once, and keeps the latest times", async () => {
    const clients = [newClient(), newClient(), newClient()];
    const recorders = clients.map((client) => new JobRunRecorder(client as never, quietLogger() as never));
    const start = new Date("2026-12-21T15:00:00.000Z");

    // Failures, so that each of the 30 is a write of its own; every third one succeeds first.
    recorders.forEach((recorder, instance) => {
      for (let run = 0; run < 10; run++) {
        const startedAt = new Date(start.getTime() + (run * 3 + instance) * MINUTE);
        recorder.started(JOB, startedAt)("failed", 1_000 + run);
        if (instance === 0) recorder.started(JOB, startedAt)("succeeded", 5_000 - run);
      }
    });
    for (const recorder of recorders) recorder.beforeApplicationShutdown();

    expect(await rows()).toEqual([
      {
        job: JOB,
        day: new Date("2026-12-21T00:00:00.000Z"),
        runs: 40,
        failures: 30,
        lastStartedAt: new Date(start.getTime() + 29 * MINUTE),
        lastSucceededAt: new Date(start.getTime() + 27 * MINUTE + 4_991),
        lastFailedAt: new Date(start.getTime() + 29 * MINUTE + 1_009),
        lastSwitchedOffAt: null,
        longestMs: 5_000,
      },
    ]);
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  describe("on one instance", () => {
    let queries = 0;
    const watched = new PrismaClient({
      adapter: new PrismaPg({ connectionString: dbUrl ?? "" }),
      log: [{ emit: "event", level: "query" }],
    });
    watched.$on("query", () => (queries += 1));
    let recorder: JobRunRecorder;

    beforeEach(() => {
      queries = 0;
      jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask", "setTimeout", "clearTimeout"] });
      recorder = new JobRunRecorder(watched as never, quietLogger() as never);
      recorder.onModuleInit();
    });

    afterEach(async () => {
      await recorder.onApplicationShutdown();
      jest.useRealTimers();
    });

    afterAll(() => watched.$disconnect());

    it("writes four times in a quiet hour of a job that ticks every minute, on the quarter hours", async () => {
      const start = new Date("2026-12-21T15:00:00.000Z").getTime();
      const wroteAt: number[] = [];
      for (let minute = 0; minute < 60; minute++) {
        jest.setSystemTime(start + minute * MINUTE);
        queries = 0;
        await tick();
        await backgroundWorkDone();
        if (queries > 0) wroteAt.push(minute);
        expect(queries).toBeLessThanOrEqual(1);
      }

      expect(wroteAt).toEqual([0, 15, 30, 45]);
      expect(await rows()).toMatchObject([{ runs: 46, failures: 0 }]);

      recorder.beforeApplicationShutdown();
      expect(await rows()).toMatchObject([
        { runs: 60, failures: 0, lastSucceededAt: new Date("2026-12-21T15:59:00.000Z") },
      ]);
    });

    it("shows a failure at once, and a job that is switched off", async () => {
      jest.setSystemTime(new Date("2026-12-21T15:00:00.000Z"));
      await tick();
      jest.setSystemTime(new Date("2026-12-21T15:01:00.000Z"));
      await tick(() => Promise.reject(new Error("no answer")));
      expect(await rows()).toMatchObject([
        { runs: 2, failures: 1, lastFailedAt: new Date("2026-12-21T15:01:00.000Z"), lastSwitchedOffAt: null },
      ]);

      jest.setSystemTime(new Date("2026-12-21T15:15:00.000Z"));
      await tick(undefined, false);
      expect(await rows()).toMatchObject([{ runs: 2, lastSwitchedOffAt: new Date("2026-12-21T15:15:00.000Z") }]);
    });
  });

  it("saves a run that ends while the API stops, before the database closes", async () => {
    const logger = quietLogger();
    const app = await Test.createTestingModule({ imports: [PrismaModule, SchedulingModule] })
      .useMocker((token) =>
        token === ConfigService ? { getOrThrow: () => dbUrl } : token === PinoLogger ? logger : undefined,
      )
      .compile();
    await app.init();
    await tick();
    await tick();

    const running = tick(() => new Promise((resolve) => setTimeout(() => resolve({}), 300)));
    await app.close();
    await running;

    expect(await rows()).toMatchObject([{ runs: 3, failures: 0 }]);
    expect(logger.error).not.toHaveBeenCalled();

    // The stopped instance no longer listens.
    await tick();
    expect(await rows()).toMatchObject([{ runs: 3 }]);
  });
});
