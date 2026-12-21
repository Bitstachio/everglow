import { type ThrottlerStorage, ThrottlerStorageService } from "@nestjs/throttler";
import { PinoLogger } from "nestjs-pino";
import { PrismaService } from "src/prisma/prisma.service";
import type { RateLimitTierName } from "./rate-limit.constants";

type Hit = Awaited<ReturnType<ThrottlerStorage["increment"]>>;

/**
 * Tiers counted across every copy of the API. They guard what a caller could
 * guess or what costs us something, so the limit has to mean what it says.
 * The other tiers are counted in memory, by each copy for itself: they stop
 * floods, where being out by the number of copies is fine, and the default
 * one would otherwise write to the database on every request.
 */
const SHARED_TIERS: ReadonlySet<string> = new Set<RateLimitTierName>(["sensitive", "uploads"]);

const SWEEP_INTERVAL_MS = 60 * 60_000;

/**
 * Where hit counters live: in Postgres for SHARED_TIERS, in memory for the
 * rest. If the database cannot count, this copy counts in memory instead, so
 * a limit is never the reason a request fails. See docs/rate-limiting.md.
 */
export class RateLimitStorage implements ThrottlerStorage {
  private sweptAt = 0;

  constructor(
    private readonly prisma: Pick<PrismaService, "$queryRaw" | "$executeRaw">,
    private readonly logger: PinoLogger,
    private readonly memory = new ThrottlerStorageService(),
  ) {
    this.logger.setContext(RateLimitStorage.name);
  }

  async increment(key: string, ttl: number, limit: number, blockDuration: number, tier: string): Promise<Hit> {
    if (SHARED_TIERS.has(tier)) {
      try {
        return await this.incrementShared(key, ttl, limit, blockDuration);
      } catch (error) {
        this.logger.warn(
          { err: error as Error, event: "rate_limit.shared_count_failed", tier },
          "Could not count a request in the database; this copy counts it in memory",
        );
      }
    }
    return this.memory.increment(key, ttl, limit, blockDuration, tier);
  }

  onApplicationShutdown(): void {
    this.memory.onApplicationShutdown();
  }

  /**
   * One statement, so requests at the same moment are counted one after the
   * other by the row's lock. The request that passes the limit starts the
   * block; the ones during it change nothing about when it ends.
   */
  private async incrementShared(key: string, ttl: number, limit: number, blockDuration: number): Promise<Hit> {
    const [row] = await this.prisma.$queryRaw<{ hits: number; secondsLeft: number }[]>`
      INSERT INTO "RateLimitBucket" AS bucket ("key", "hits", "resetsAt")
      VALUES (${key}, 1, now() + ${ttl}::int * interval '1 millisecond')
      ON CONFLICT ("key") DO UPDATE SET
        "hits" = CASE WHEN bucket."resetsAt" <= now() THEN 1 ELSE bucket."hits" + 1 END,
        "resetsAt" = CASE
          WHEN bucket."resetsAt" <= now() THEN EXCLUDED."resetsAt"
          WHEN bucket."hits" = ${limit}::int THEN now() + ${blockDuration}::int * interval '1 millisecond'
          ELSE bucket."resetsAt"
        END
      RETURNING "hits", ceil(extract(epoch FROM "resetsAt" - now()))::int AS "secondsLeft"`;
    this.sweepNowAndThen();

    const isBlocked = row.hits > limit;
    return {
      totalHits: row.hits,
      timeToExpire: row.secondsLeft,
      isBlocked,
      timeToBlockExpire: isBlocked ? row.secondsLeft : 0,
    };
  }

  /** Deletes expired rows in the background, at most once an hour and only while there is traffic. */
  private sweepNowAndThen(): void {
    if (Date.now() - this.sweptAt < SWEEP_INTERVAL_MS) return;
    this.sweptAt = Date.now();
    this.prisma.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "resetsAt" < now()`.catch((error: unknown) =>
      this.logger.warn(
        { err: error as Error, event: "rate_limit.sweep_failed" },
        "Could not delete expired rate limit counters; the next hour tries again",
      ),
    );
  }
}
