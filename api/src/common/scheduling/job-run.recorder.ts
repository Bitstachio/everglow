import { BeforeApplicationShutdown, Injectable, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import { PinoLogger } from "nestjs-pino";
import { backgroundWorkDone, trackBackgroundWork } from "src/common/shutdown/background-work";
import { reportingDay } from "src/common/utils/reporting-day";
import { PrismaService } from "src/prisma/prisma.service";
import { JobRunObserver, JobRunOutcome, observeJobRuns } from "./run-scheduled-job";

/**
 * A job is written at most once in each quarter of an hour, on the clock, when
 * nothing fails. The gallery and receipt jobs use the database on the quarter
 * hours anyway, so the job that ticks every minute adds no wake-up of its own
 * to a database that sleeps when idle.
 */
const WRITE_WINDOW_MS = 15 * 60_000;

/** A run still going after this long has its start written, in case its end never comes. */
const LONG_RUN_MS = 60_000;

/** What happened to a job on one day and isn't written yet. */
interface JobRuns {
  job: string;
  day: string;
  runs: number;
  failures: number;
  lastStartedAt?: Date;
  lastSucceededAt?: Date;
  lastFailedAt?: Date;
  lastSwitchedOffAt?: Date;
  longestMs?: number;
}

const latest = (a?: Date, b?: Date): Date | undefined => (a && b ? (a > b ? a : b) : (a ?? b));

const merge = (a: JobRuns, b: JobRuns): JobRuns => ({
  job: a.job,
  day: a.day,
  runs: a.runs + b.runs,
  failures: a.failures + b.failures,
  lastStartedAt: latest(a.lastStartedAt, b.lastStartedAt),
  lastSucceededAt: latest(a.lastSucceededAt, b.lastSucceededAt),
  lastFailedAt: latest(a.lastFailedAt, b.lastFailedAt),
  lastSwitchedOffAt: latest(a.lastSwitchedOffAt, b.lastSwitchedOffAt),
  longestMs: a.longestMs === undefined ? b.longestMs : Math.max(a.longestMs, b.longestMs ?? 0),
});

/**
 * Keeps in `JobRunDay` how every scheduled job does, for the admin dashboard
 * (docs/alerting.md, "Job runs in the database"). It hears about the runs from
 * runScheduledJob, so a scheduler has nothing to do for it.
 *
 * Runs are gathered in memory and written rarely; a failure and the end of a
 * long run are written at once. Nothing here throws into a job or makes one wait.
 */
@Injectable()
export class JobRunRecorder implements JobRunObserver, OnModuleInit, BeforeApplicationShutdown, OnApplicationShutdown {
  /** By job and day. */
  private readonly pending = new Map<string, JobRuns>();
  /** The quarter of an hour each job was last written in. */
  private readonly writtenIn = new Map<string, number>();
  /** One write after the other, so the jobs of a full hour together take one connection. */
  private writes: Promise<void> = Promise.resolve();
  private stopping = false;
  private stopObserving: () => void = () => undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  onModuleInit(): void {
    this.stopObserving = observeJobRuns(this);
  }

  /** From here on nothing is held back: what a job still running does is written as it ends. */
  beforeApplicationShutdown(): void {
    this.stopping = true;
    for (const { job } of this.pending.values()) this.write(job);
  }

  async onApplicationShutdown(): Promise<void> {
    await backgroundWorkDone();
    this.stopObserving();
  }

  switchedOff(job: string): void {
    const now = new Date();
    this.add({ job, day: reportingDay(now), runs: 0, failures: 0, lastSwitchedOffAt: now });
  }

  started(job: string, startedAt: Date): (outcome: JobRunOutcome, durationMs: number) => void {
    // A run belongs to the day it started on, also when it ends after midnight.
    const run = { job, day: reportingDay(startedAt), lastStartedAt: startedAt };
    let startWritten = false;
    const longRun = setTimeout(() => {
      startWritten = true;
      this.add({ ...run, runs: 0, failures: 0 });
    }, LONG_RUN_MS);
    longRun.unref();

    return (outcome, durationMs) => {
      clearTimeout(longRun);
      // The instance that has the lock records the run.
      if (outcome === "elsewhere") return;
      const endedAt = new Date(startedAt.getTime() + durationMs);
      if (outcome === "succeeded") {
        // Its start alone reads as cut off, and the next tick of a daily job is a day away.
        this.add({ ...run, runs: 1, failures: 0, lastSucceededAt: endedAt, longestMs: durationMs }, startWritten);
      } else {
        this.add({ ...run, runs: 1, failures: 1, lastFailedAt: endedAt, longestMs: durationMs });
      }
    };
  }

  private add(change: JobRuns, atOnce = false): void {
    this.hold(change);
    const window = Math.floor(Date.now() / WRITE_WINDOW_MS);
    const canWait = change.failures === 0 && !atOnce && !this.stopping;
    if (canWait && this.writtenIn.get(change.job) === window) return;

    this.writtenIn.set(change.job, window);
    this.write(change.job);
  }

  private hold(change: JobRuns): void {
    const key = `${change.job} ${change.day}`;
    const held = this.pending.get(key);
    this.pending.set(key, held ? merge(held, change) : change);
  }

  private write(job: string): void {
    this.writes = trackBackgroundWork(this.writes.then(() => this.save(job)));
  }

  /** Writes what is held for a job: one row, or two around midnight. Never rejects. */
  private async save(job: string): Promise<void> {
    for (const key of [...this.pending.keys()]) {
      // Read only now: a run may have ended while the row before was written.
      const runs = this.pending.get(key);
      if (runs?.job !== job) continue;
      this.pending.delete(key);
      try {
        await this.upsert(runs);
      } catch (error) {
        // Held for the job's next tick, so that an outage of the database shows
        // up once it is over. A write that was saved without an answer is then
        // counted twice, which is better than a failure nobody sees.
        this.hold(runs);
        this.writtenIn.delete(job);
        this.logger.error(
          { err: error as Error, event: "job_run.save_failed", job },
          "A scheduled job's runs were not saved; its next tick tries again",
        );
      }
    }
  }

  /** Adds to the day's row in one statement, so instances that write at the same moment lose nothing. */
  private async upsert(runs: JobRuns): Promise<void> {
    const at = (date?: Date) => date?.toISOString() ?? null;
    await this.prisma.$executeRaw`
      INSERT INTO "JobRunDay" AS saved
        ("job", "day", "runs", "failures", "lastStartedAt", "lastSucceededAt", "lastFailedAt", "lastSwitchedOffAt",
         "longestMs")
      VALUES (${runs.job}, ${runs.day}::date, ${runs.runs}, ${runs.failures}, ${at(runs.lastStartedAt)}::timestamp(3),
        ${at(runs.lastSucceededAt)}::timestamp(3), ${at(runs.lastFailedAt)}::timestamp(3),
        ${at(runs.lastSwitchedOffAt)}::timestamp(3), ${runs.longestMs ?? null}::int)
      ON CONFLICT ("job", "day") DO UPDATE SET
        "runs" = saved."runs" + EXCLUDED."runs",
        "failures" = saved."failures" + EXCLUDED."failures",
        "lastStartedAt" = GREATEST(saved."lastStartedAt", EXCLUDED."lastStartedAt"),
        "lastSucceededAt" = GREATEST(saved."lastSucceededAt", EXCLUDED."lastSucceededAt"),
        "lastFailedAt" = GREATEST(saved."lastFailedAt", EXCLUDED."lastFailedAt"),
        "lastSwitchedOffAt" = GREATEST(saved."lastSwitchedOffAt", EXCLUDED."lastSwitchedOffAt"),
        "longestMs" = GREATEST(saved."longestMs", EXCLUDED."longestMs")`;
  }
}
