/**
 * How the background work is doing, against a real Postgres. Runs in CI;
 * opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Its jobs have names of their own. Deliveries and stuck work are counted in
 * the whole database, so those numbers are compared with the ones before.
 */
import { Injectable } from "@nestjs/common";
import { Cron, ScheduleModule, SchedulerRegistry } from "@nestjs/schedule";
import { Test, type TestingModule } from "@nestjs/testing";
import { randomUUID } from "crypto";
import {
  NotificationDeliveryStatus,
  NotificationStatus,
  NotificationType,
  Prisma,
  ReportReason,
  ReportTargetType,
} from "generated/prisma/client";
import { AppHealthService } from "src/metrics/app-health.service";
import { cleanUp, createUser, describeDbSuite, newClient } from "./helpers";

const SUB_PREFIX = "dbtest|app-health|";
const HOURLY = "dbtest.hourly";
const DAILY = "dbtest.daily";
const MAX_ATTEMPTS = 3;

/** 12:10 in Toronto, 16:10 UTC. */
const NOW = new Date("2018-07-10T16:10:00.000Z");
const at = (time: string) => new Date(`2018-07-${time}:00.000Z`);
const date = (day: string) => new Date(`2018-07-${day}T00:00:00.000Z`);

@Injectable()
class Jobs {
  @Cron("0 * * * *", { name: HOURLY })
  hourly() {}

  @Cron("20 0 * * *", { name: DAILY, timeZone: "America/Toronto" })
  daily() {}
}

describeDbSuite("app health")("how the background work is doing, against Postgres", () => {
  const db = newClient();
  const reportIds: string[] = [];
  let module: TestingModule;
  let service: AppHealthService;

  const healthOf = async (job: string, now = NOW) =>
    (await service.appHealth(now)).jobs.find((health) => health.job === job)!;
  const ran = (job: string, day: string, data: Partial<Prisma.JobRunDayUncheckedCreateInput>) =>
    db.jobRunDay.create({ data: { job, day: date(day), runs: 1, failures: 0, ...data } });

  beforeAll(async () => {
    module = await Test.createTestingModule({ imports: [ScheduleModule.forRoot()], providers: [Jobs] }).compile();
    await module.init();
    const scheduler = module.get(SchedulerRegistry);
    for (const job of scheduler.getCronJobs().values()) await job.stop();
    service = new AppHealthService(db as never, scheduler, { getOrThrow: () => MAX_ATTEMPTS } as never);
  });

  afterEach(async () => {
    await db.jobRunDay.deleteMany({ where: { job: { in: [HOURLY, DAILY] } } });
    await db.report.deleteMany({ where: { id: { in: reportIds.splice(0) } } });
    await cleanUp(db, [], SUB_PREFIX);
  });

  afterAll(async () => {
    await module.close();
    await db.$disconnect();
  });

  it("takes the jobs and their times from the scheduler, recorded or not", async () => {
    const { checkedAt, jobs } = await service.appHealth(NOW);

    expect(checkedAt).toEqual(NOW);
    expect(jobs).toMatchObject([
      { job: DAILY, status: "NOT_SEEN", cron: "20 0 * * *", timeZone: "America/Toronto", expectedAt: null },
      { job: HOURLY, status: "NOT_SEEN", cron: "0 * * * *", expectedAt: null, longestMs: null, runsLast7Days: 0 },
    ]);
  });

  it("is healthy after a run that worked, and expects the next one in the job's own time zone", async () => {
    await ran(DAILY, "10", { lastStartedAt: at("10T04:20"), lastSucceededAt: at("10T04:21"), longestMs: 60_000 });

    expect(await healthOf(DAILY)).toMatchObject({
      status: "HEALTHY",
      expectedAt: at("11T04:20"),
      lastStartedAt: at("10T04:20"),
      lastSucceededAt: at("10T04:21"),
      lastFailedAt: null,
      longestMs: 60_000,
    });
  });

  it("is late once a run is more than half an hour overdue", async () => {
    await ran(HOURLY, "10", { lastStartedAt: at("10T14:00"), lastSucceededAt: at("10T14:01") });
    // Due at 15:00, and it is 16:10.
    expect(await healthOf(HOURLY)).toMatchObject({ status: "LATE", expectedAt: at("10T15:00") });

    await db.jobRunDay.updateMany({ where: { job: HOURLY }, data: { lastSucceededAt: at("10T15:01") } });
    // Due at 16:00, and a run can take that long to be written.
    expect(await healthOf(HOURLY)).toMatchObject({ status: "HEALTHY", expectedAt: at("10T16:00") });
  });

  it("is on time until half an hour after a run was due, and late a moment later", async () => {
    await ran(HOURLY, "10", { lastStartedAt: at("10T14:00"), lastSucceededAt: at("10T14:01") });
    const limit = at("10T15:30");

    expect(await healthOf(HOURLY, limit)).toMatchObject({ status: "HEALTHY", expectedAt: at("10T15:00") });
    expect((await healthOf(HOURLY, new Date(limit.getTime() + 1))).status).toBe("LATE");
  });

  it("is late, not unseen, when it stopped weeks ago", async () => {
    await db.jobRunDay.create({
      data: {
        job: HOURLY,
        day: new Date("2018-05-01T00:00:00Z"),
        runs: 24,
        failures: 1,
        lastSucceededAt: at("01T00:00"),
      },
    });

    expect(await healthOf(HOURLY)).toMatchObject({ status: "LATE", runsLast7Days: 0, failuresLast7Days: 0 });
  });

  it("is failing when the latest run failed, and not when a later one worked", async () => {
    await ran(HOURLY, "10", { failures: 1, lastSucceededAt: at("10T15:01"), lastFailedAt: at("10T16:01") });
    expect((await healthOf(HOURLY)).status).toBe("FAILING");

    await db.jobRunDay.updateMany({ where: { job: HOURLY }, data: { lastSucceededAt: at("10T16:02") } });
    expect((await healthOf(HOURLY)).status).toBe("HEALTHY");
  });

  it("is running while a start has no end, until the next run is overdue", async () => {
    await ran(HOURLY, "10", { lastStartedAt: at("10T16:00"), lastSucceededAt: at("10T15:01") });
    expect((await healthOf(HOURLY)).status).toBe("RUNNING");

    await db.jobRunDay.updateMany({
      where: { job: HOURLY },
      data: { lastStartedAt: at("10T14:00"), lastSucceededAt: at("10T13:01") },
    });
    expect((await healthOf(HOURLY)).status).toBe("LATE");
  });

  it("is switched off when its last tick did nothing, however long ago it ran", async () => {
    await ran(HOURLY, "10", { runs: 0, lastSwitchedOffAt: at("10T16:00") });
    expect(await healthOf(HOURLY)).toMatchObject({ status: "SWITCHED_OFF", expectedAt: null });

    await db.jobRunDay.updateMany({ where: { job: HOURLY }, data: { lastSucceededAt: at("10T16:05") } });
    expect((await healthOf(HOURLY)).status).toBe("HEALTHY");
  });

  it("adds up the last 7 days, and lists the worst first", async () => {
    await ran(HOURLY, "03", { runs: 100, failures: 100 });
    await ran(HOURLY, "04", { runs: 24, failures: 2, longestMs: 900 });
    await ran(HOURLY, "10", { runs: 12, failures: 1, lastSucceededAt: at("10T16:00") });

    const { jobs } = await service.appHealth(NOW);

    expect(jobs.map(({ job }) => job)).toEqual([DAILY, HOURLY]);
    expect(jobs[1]).toMatchObject({ status: "HEALTHY", runsLast7Days: 36, failuresLast7Days: 3, longestMs: 900 });
  });

  it("counts pushes of the last 24 hours, and what is stuck", async () => {
    const before = await service.appHealth(NOW);
    const userId = await createUser(db, SUB_PREFIX);
    const notify = (createdAt: Date, status: NotificationStatus, deliveries: [NotificationDeliveryStatus, Date][]) =>
      db.notification.create({
        data: {
          userId,
          type: Object.values(NotificationType)[0],
          data: {},
          dedupeKey: `${SUB_PREFIX}${randomUUID()}`,
          status,
          createdAt,
          deliveries: {
            create: deliveries.map(([state, time]) => ({ deviceId: randomUUID(), status: state, createdAt: time })),
          },
        },
      });
    const { DELIVERED, FAILED, TICKETED } = NotificationDeliveryStatus;
    await notify(at("10T12:00"), NotificationStatus.SENT, [
      [DELIVERED, at("10T12:00")],
      [DELIVERED, at("09T16:11")],
      [DELIVERED, at("09T16:09")],
      [FAILED, at("10T12:00")],
      [TICKETED, at("10T16:09")],
    ]);
    await notify(at("04T12:00"), NotificationStatus.FAILED, []);
    await notify(at("03T12:00"), NotificationStatus.FAILED, []);
    for (const deletionAttempts of [MAX_ATTEMPTS - 1, MAX_ATTEMPTS]) {
      const id = await createUser(db, SUB_PREFIX);
      await db.user.update({ where: { id }, data: { deletionStartedAt: NOW, deletionAttempts } });
    }
    for (const quarantineFailedAt of [NOW, null]) {
      const { id } = await db.report.create({
        data: {
          eventTitle: "Db test",
          targetType: ReportTargetType.EVENT,
          reason: ReportReason.SPAM,
          evidence: { create: { objectS3Key: `${SUB_PREFIX}${randomUUID()}`, quarantineFailedAt } },
        },
      });
      reportIds.push(id);
    }

    const after = await service.appHealth(NOW);

    expect({
      delivered: after.notifications.delivered - before.notifications.delivered,
      failed: after.notifications.failed - before.notifications.failed,
      waiting: after.notifications.waiting - before.notifications.waiting,
    }).toEqual({ delivered: 2, failed: 1, waiting: 1 });
    expect({
      accountDeletions: after.stuck.accountDeletions - before.stuck.accountDeletions,
      evidenceCopies: after.stuck.evidenceCopies - before.stuck.evidenceCopies,
      notifications: after.stuck.notifications - before.stuck.notifications,
    }).toEqual({ accountDeletions: 1, evidenceCopies: 1, notifications: 1 });
  });
});
