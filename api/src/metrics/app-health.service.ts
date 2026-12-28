import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SchedulerRegistry } from "@nestjs/schedule";
import { type JobRunDay, NotificationDeliveryStatus, NotificationStatus, type Prisma } from "generated/prisma/client";
import { reportingDay } from "src/common/utils/reporting-day";
import { FAILED_EVIDENCE_COPIES } from "src/moderation/evidence/evidence.constants";
import { calendarDateOf } from "src/plans/gallery-schedule";
import { PrismaService } from "src/prisma/prisma.service";
import {
  type AppHealthResponseDto,
  JOB_STATUSES,
  type JobHealthDto,
  type JobStatus,
  type NotificationDeliveriesDto,
  type StuckWorkDto,
} from "./dto/app-health-response.dto";
import { addDays } from "./metrics-range";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Days a job's runs and failures are added up over, today included. */
const DAYS = 7;

/**
 * How long after a run was due it counts as late. Runs are written up to 15
 * minutes after they end (JobRunRecorder), and need some minutes themselves.
 */
const LATE_AFTER_MS = 30 * MINUTE_MS;

/** The order of the list. */
const WORST_FIRST: JobStatus[] = [
  JOB_STATUSES.LATE,
  JOB_STATUSES.FAILING,
  JOB_STATUSES.NOT_SEEN,
  JOB_STATUSES.RUNNING,
  JOB_STATUSES.HEALTHY,
  JOB_STATUSES.SWITCHED_OFF,
];

type CronTime = ReturnType<SchedulerRegistry["getCronJob"]>["cronTime"];

/**
 * How the background work is doing. Which jobs there are and when each runs
 * comes from the scheduler itself: every `@Cron` is named after its job.
 */
@Injectable()
export class AppHealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduler: SchedulerRegistry,
    private readonly config: ConfigService,
  ) {}

  async appHealth(now: Date = new Date()): Promise<AppHealthResponseDto> {
    const [jobs, notifications, stuck] = await Promise.all([this.jobs(now), this.notifications(now), this.stuck(now)]);
    return { checkedAt: now, jobs, notifications, stuck };
  }

  private async jobs(now: Date): Promise<JobHealthDto[]> {
    const crons = [...this.scheduler.getCronJobs()];
    // The latest days of each job, however long ago: a job that stopped has none in the last week.
    const rows = await this.prisma.$queryRaw<JobRunDay[]>`
      SELECT latest.*
      FROM unnest(${crons.map(([job]) => job)}::text[]) AS known("job")
      CROSS JOIN LATERAL (
        SELECT * FROM "JobRunDay" r WHERE r."job" = known."job" ORDER BY r."day" DESC LIMIT ${DAYS}
      ) latest`;
    return crons
      .map(([job, { cronTime }]) =>
        healthOf(
          job,
          cronTime,
          rows.filter((row) => row.job === job),
          now,
        ),
      )
      .sort((a, b) => WORST_FIRST.indexOf(a.status) - WORST_FIRST.indexOf(b.status) || (a.job < b.job ? -1 : 1));
  }

  private async notifications(now: Date): Promise<NotificationDeliveriesDto> {
    const rows = await this.prisma.notificationDelivery.groupBy({
      by: ["status"],
      // Every status is named so that the index on both columns is used.
      where: {
        status: { in: Object.values(NotificationDeliveryStatus) },
        createdAt: { gte: new Date(now.getTime() - DAY_MS) },
      },
      _count: { _all: true },
    });
    const of = (status: NotificationDeliveryStatus) => rows.find((row) => row.status === status)?._count._all ?? 0;
    return {
      delivered: of(NotificationDeliveryStatus.DELIVERED),
      failed: of(NotificationDeliveryStatus.FAILED),
      waiting: of(NotificationDeliveryStatus.TICKETED),
    };
  }

  private async stuck(now: Date): Promise<StuckWorkDto> {
    const maxAttempts = this.config.getOrThrow<number>("users.accountDeletionMaxAttempts");
    const givenUp: Prisma.UserWhereInput = { deletionStartedAt: { not: null }, deletionAttempts: { gte: maxAttempts } };
    const [accountDeletions, evidenceCopies, notifications] = await Promise.all([
      this.prisma.user.count({ where: givenUp }),
      this.prisma.reportEvidence.count({ where: FAILED_EVIDENCE_COPIES }),
      this.prisma.notification.count({
        where: { status: NotificationStatus.FAILED, createdAt: { gte: new Date(now.getTime() - DAYS * DAY_MS) } },
      }),
    ]);
    return { accountDeletions, evidenceCopies, notifications };
  }
}

const latest = (dates: (Date | null)[]): Date | null =>
  dates.reduce((last, date) => (date !== null && (last === null || date > last) ? date : last), null);

/** `rows` are the job's latest days, newest first. */
const healthOf = (job: string, cronTime: CronTime, rows: JobRunDay[], now: Date): JobHealthDto => {
  const since = addDays(reportingDay(now), 1 - DAYS);
  const recent = rows.filter(({ day }) => calendarDateOf(day) >= since);
  const lastStartedAt = latest(rows.map((row) => row.lastStartedAt));
  const lastSucceededAt = latest(rows.map((row) => row.lastSucceededAt));
  const lastFailedAt = latest(rows.map((row) => row.lastFailedAt));
  const lastSwitchedOffAt = latest(rows.map((row) => row.lastSwitchedOffAt));
  const { status, expectedAt } = statusOf(cronTime, now, {
    lastStartedAt,
    lastSucceededAt,
    lastFailedAt,
    lastSwitchedOffAt,
  });
  return {
    job,
    status,
    cron: cronTime.source.toString(),
    timeZone: cronTime.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    expectedAt,
    lastStartedAt,
    lastSucceededAt,
    lastFailedAt,
    longestMs: rows.find(({ longestMs }) => longestMs !== null)?.longestMs ?? null,
    runsLast7Days: recent.reduce((sum, { runs }) => sum + runs, 0),
    failuresLast7Days: recent.reduce((sum, { failures }) => sum + failures, 0),
  };
};

/**
 * What the recorded times say (api/docs/alerting.md, "Job runs in the
 * database"). A run that was cut off looks like one that is still going, so
 * RUNNING ends when the next run is overdue.
 */
const statusOf = (
  cronTime: CronTime,
  now: Date,
  at: Record<"lastStartedAt" | "lastSucceededAt" | "lastFailedAt" | "lastSwitchedOffAt", Date | null>,
): { status: JobStatus; expectedAt: Date | null } => {
  const lastEndedAt = latest([at.lastSucceededAt, at.lastFailedAt]);
  const lastSeenAt = latest([at.lastStartedAt, lastEndedAt]);
  if (at.lastSwitchedOffAt !== null && (lastSeenAt === null || at.lastSwitchedOffAt > lastSeenAt)) {
    return { status: JOB_STATUSES.SWITCHED_OFF, expectedAt: null };
  }
  if (lastSeenAt === null) return { status: JOB_STATUSES.NOT_SEEN, expectedAt: null };

  const expectedAt = cronTime.getNextDateFrom(lastSeenAt, cronTime.timeZone).toJSDate();
  if (now.getTime() - expectedAt.getTime() > LATE_AFTER_MS) return { status: JOB_STATUSES.LATE, expectedAt };
  if (at.lastFailedAt !== null && at.lastFailedAt === lastEndedAt) return { status: JOB_STATUSES.FAILING, expectedAt };
  if (lastEndedAt === null || lastSeenAt > lastEndedAt) return { status: JOB_STATUSES.RUNNING, expectedAt };
  return { status: JOB_STATUSES.HEALTHY, expectedAt };
};
