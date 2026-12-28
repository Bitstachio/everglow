import { PinoLogger } from "nestjs-pino";
import { AlertEvent } from "src/common/logging/alert-events.constants";
import { trackBackgroundWork } from "src/common/shutdown/background-work";

export interface ScheduledJob<TResult extends object> {
  /** Human name used in the log messages, e.g. "Pending photo cleanup". */
  name: string;
  /** The job's config flag as read; anything but true skips the run without a log line. */
  enabled: boolean | undefined;
  /** Heartbeat logged after every run that returns, idle runs included. */
  completedEvent: AlertEvent;
  /** Logged instead of the heartbeat when the run throws. */
  failedEvent: AlertEvent;
  /** The work. Its result (the job's counts) is spread into the heartbeat. */
  run: () => Promise<TResult>;
}

/** `elsewhere`: another instance held the job's lock, so nothing ran here. */
export type JobRunOutcome = "succeeded" | "failed" | "elsewhere";

/** Hears about every tick of every job. Jobs are named by `jobKey`. */
export interface JobRunObserver {
  switchedOff(job: string): void;
  /** Called as a run starts. What it returns is called once, when that run ends. */
  started(job: string, startedAt: Date): (outcome: JobRunOutcome, durationMs: number) => void;
}

let observer: JobRunObserver | undefined;

/**
 * Has `next` hear about the jobs from now on, until the function it returns is
 * called. One per process, set here rather than passed in, so that a scheduler
 * can't forget it: JobRunRecorder is the one that listens.
 */
export const observeJobRuns = (next: JobRunObserver): (() => void) => {
  observer = next;
  return () => {
    if (observer === next) observer = undefined;
  };
};

/** Keeping track of a job must never change how the job itself goes. */
const quietly = <T>(tell: () => T): T | undefined => {
  try {
    return tell();
  } catch {
    return undefined;
  }
};

/** A job's lasting name: its heartbeat event without the ending, e.g. `photo.pending_cleanup`. */
export const jobKey = (completedEvent: AlertEvent): string => completedEvent.replace(/\.run_completed$/, "");

/**
 * The body of every @Cron handler: skip when disabled, run, then log exactly
 * one line saying how the run ended.
 *
 * The heartbeat is the point. A cron job that stops firing logs no error, so
 * the only way to notice is the absence of a line that every healthy run
 * writes, idle ones included. See docs/alerting.md.
 *
 * Never throws: nothing awaits a cron tick, so an error escaping it would be
 * an unhandled rejection rather than something a caller could act on.
 */
export const runScheduledJob = async <TResult extends object>(
  logger: PinoLogger,
  job: ScheduledJob<TResult>,
): Promise<void> => {
  if (!job.enabled) {
    quietly(() => observer?.switchedOff(jobKey(job.completedEvent)));
    return;
  }
  // All of it, not only the work: a stopping API closes the database once
  // nothing is tracked, and how the run ended has yet to be recorded.
  await trackBackgroundWork(runAndLog(logger, job));
};

const runAndLog = async <TResult extends object>(logger: PinoLogger, job: ScheduledJob<TResult>): Promise<void> => {
  const startedAt = Date.now();
  const ended = quietly(() => observer?.started(jobKey(job.completedEvent), new Date(startedAt)));
  try {
    const result = await job.run();
    const durationMs = Date.now() - startedAt;
    logger.info({ ...result, event: job.completedEvent, durationMs }, `${job.name} run completed`);
    quietly(() => ended?.("ranElsewhere" in result && result.ranElsewhere ? "elsewhere" : "succeeded", durationMs));
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    logger.error({ err: error as Error, event: job.failedEvent, durationMs }, `${job.name} run failed`);
    quietly(() => ended?.("failed", durationMs));
  }
};
