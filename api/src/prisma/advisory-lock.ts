import { Prisma, PrismaClient } from "generated/prisma/client";

/**
 * Takes a transaction-scoped Postgres advisory lock on `key`, held until the
 * transaction ends. Two transactions that lock the same key run their
 * check-then-insert one after the other, so a count cannot be read stale by a
 * concurrent insert. Keys are free text; hashtextextended maps them to the
 * 64-bit lock space.
 */
export const lockForTransaction = async (tx: Prisma.TransactionClient, key: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
};

/**
 * Takes several of these locks in one statement, in the order given. One
 * statement each would add a round trip per lock, and a few thousand of those
 * take longer than a transaction may.
 */
export const lockAllForTransaction = async (tx: Prisma.TransactionClient, keys: string[]): Promise<void> => {
  if (keys.length === 0) return;
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(k."key", 0))
    FROM unnest(${keys}::text[]) WITH ORDINALITY AS k("key", "position")
    ORDER BY k."position"`;
};

/**
 * How often the transaction that holds a lock is used while the work runs.
 * Neon ends a session whose transaction sits idle for 5 minutes, and networks
 * drop quiet connections in about as long; either would release the lock
 * under a run that is still going.
 */
const KEEP_ALIVE_MS = 60_000;

/**
 * Runs `work` unless another instance is running it under the same `key`, for
 * jobs that every replica schedules but one run at a time is enough (and N
 * would cost N times the calls). A transaction holds a transaction-scoped
 * advisory lock for as long as `work` runs; `work` uses its own connections,
 * not that transaction. A replica that finds the lock held skips the run and
 * gets `{ ran: false }`. `timeoutMs` bounds how long the lock is held: past
 * it, the holding transaction is rolled back and the lock released, so make
 * it longer than any run. A run whose lock was lost on the way rejects once
 * its work is done.
 *
 * The transaction keeps one connection of `prisma`'s pool for the whole run.
 * A scheduled job that can take minutes goes through JobLockService, which
 * holds its locks on a pool of their own.
 */
export const runExclusively = async <T>(
  prisma: Pick<PrismaClient, "$transaction">,
  key: string,
  timeoutMs: number,
  work: () => Promise<T>,
): Promise<{ ran: true; result: T } | { ran: false }> =>
  prisma.$transaction(
    async (tx) => {
      const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS "locked"`;
      if (!row?.locked) return { ran: false as const };
      const stopKeepAlive = keepAlive(tx);
      try {
        return { ran: true as const, result: await work() };
      } finally {
        await stopKeepAlive();
      }
    },
    { timeout: timeoutMs, maxWait: 10_000 },
  );

/** Uses the transaction every minute until stopped. A failed use is left for the commit to report. */
const keepAlive = (tx: Prisma.TransactionClient): (() => Promise<unknown>) => {
  let last: Promise<unknown> = Promise.resolve();
  const timer = setInterval(() => {
    last = tx.$queryRaw`SELECT 1`.catch(() => undefined);
  }, KEEP_ALIVE_MS);
  return () => {
    clearInterval(timer);
    return last;
  };
};
