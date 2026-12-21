import { Injectable, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "generated/prisma/client";
import { backgroundWorkDone } from "src/common/shutdown/background-work";
import { runExclusively } from "./advisory-lock";
import { databasePool } from "./database-pool";

/** A run's result, or that another instance held the job's lock, so this one did nothing. */
export type JobRun<T extends object> = T | { ranElsewhere: true };

/**
 * Runs a scheduled job on one API instance at a time. Every instance fires
 * every `@Cron`, so with two of them (or for the minutes of a rolling deploy)
 * a job would otherwise run twice at once.
 *
 * The lock takes a connection for as long as the job runs, and several jobs
 * start on the hour together. They hold their locks on this small pool of
 * their own, so however long they run, the pool that requests and the jobs'
 * own queries use stays whole. Its connections open on a job's first query
 * and close seconds after it ends.
 */
@Injectable()
export class JobLockService implements OnApplicationShutdown {
  private readonly client: PrismaClient;

  constructor(configService: ConfigService) {
    const connectionString = configService.getOrThrow<string>("DATABASE_URL");
    this.client = new PrismaClient({ adapter: new PrismaPg(databasePool(connectionString)) });
  }

  /** A running job keeps its lock until it ends. */
  async onApplicationShutdown(): Promise<void> {
    await backgroundWorkDone();
    await this.client.$disconnect();
  }

  /** `key` names the job; `timeoutMs` frees the lock of a run that hangs, so make it longer than any real run. */
  async run<T extends object>(key: string, timeoutMs: number, work: () => Promise<T>): Promise<JobRun<T>> {
    const run = await runExclusively(this.client, key, timeoutMs, work);
    return run.ran ? run.result : { ranElsewhere: true };
  }
}
