/**
 * Stopping the API while a scheduled job runs, against a real Postgres: the
 * job must end with its lock and its connections intact, because what it uses
 * closes after it. Opt-in, and not in CI:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 */
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { runScheduledJob } from "src/common/scheduling/run-scheduled-job";
import { JobLockService } from "src/prisma/job-lock.service";
import { PrismaService } from "src/prisma/prisma.service";
import { dbUrl, describeDbSuite, quietLogger } from "./helpers";

const LOCK_KEY = "dbtest:graceful-stop";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const newInstance = async () => {
  const moduleRef = await Test.createTestingModule({
    providers: [PrismaService, JobLockService, { provide: ConfigService, useValue: { getOrThrow: () => dbUrl } }],
  }).compile();
  return moduleRef.init();
};

describeDbSuite("graceful stop")("stopping during a scheduled job against Postgres", () => {
  it("lets the job end and keeps its lock until then", async () => {
    const stopping = await newInstance();
    const other = await newInstance();
    const logger = quietLogger();
    const prisma = stopping.get(PrismaService);
    const lock = stopping.get(JobLockService);

    const job = runScheduledJob(logger as never, {
      name: "Slow job",
      enabled: true,
      completedEvent: "job.completed" as never,
      failedEvent: "job.failed" as never,
      run: () =>
        lock.run(LOCK_KEY, 60_000, async () => {
          await pause(600);
          const [row] = await prisma.$queryRaw<{ one: number }[]>`SELECT 1 AS one`;
          return row;
        }),
    });
    await pause(200);

    const stopped = stopping.close();
    await pause(100);
    await expect(other.get(JobLockService).run(LOCK_KEY, 60_000, () => Promise.resolve({}))).resolves.toEqual({
      ranElsewhere: true,
    });

    await Promise.all([job, stopped]);
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ one: 1, event: "job.completed" }),
      expect.any(String),
    );
    await expect(other.get(JobLockService).run(LOCK_KEY, 60_000, () => Promise.resolve({}))).resolves.toEqual({});
    await other.close();
  });
});
