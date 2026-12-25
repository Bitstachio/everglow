import "server-only";
import { Prisma, PrismaClient } from "@/features/work/generated/client";
import { createPostgresAdapter } from "@/features/work/postgres-adapter";
import { WorkError } from "@/features/work/work-error";
import { getEnv } from "@/lib/env";

export type WorkTransaction = Prisma.TransactionClient;

/**
 * The longest wait for one answer. A connection can go silent without closing, and without a limit every page that uses
 * it waits forever. It is longer than the 10 seconds the database gives a query (docs/deploy.md), so a slow query fails
 * with the database's own error. Together with the wait for a connection it fits in the 30 seconds of an agent's call.
 */
const ANSWER_TIMEOUT_MS = 12_000;

const createClient = (connectionString: string) =>
  new PrismaClient({
    adapter: createPostgresAdapter({
      connectionString,
      // Per server process. A small team needs few, and a small Postgres allows few.
      max: 5,
      // The default waits forever, and with it every page that asks.
      connectionTimeoutMillis: 5_000,
      query_timeout: ANSWER_TIMEOUT_MS,
      // Asks a quiet connection now and then whether it is still there, so that nothing on the way forgets it.
      keepAlive: true,
      keepAliveInitialDelayMillis: 5_000,
      // Prisma writes and reads times without their zone, so in any other zone they are stored hours off, unnoticed. The
      // pool waits for this before it lends out the connection. PgBouncer keeps this setting for each client too.
      onConnect: (client) => client.query("SET TIME ZONE 'UTC'"),
    }),
    // The longer formats print what was being saved.
    errorFormat: "minimal",
  });

// On globalThis because `next dev` loads this file again after each change, and every copy would keep its connections.
const store = globalThis as typeof globalThis & { workDatabase?: PrismaClient };

/** Whether this dashboard has a tracker at all. It says nothing about whether the database answers. */
export const hasWorkDatabase = () => getEnv().WORK_DATABASE_URL !== undefined;

/** Connects on first use, never when the server starts: the rest of the dashboard doesn't need the tracker. */
const getClient = () => {
  const url = getEnv().WORK_DATABASE_URL;
  if (!url) throw new WorkError("NOT_CONFIGURED");
  return (store.workDatabase ??= createClient(url));
};

/** Postgres is stopping, has no connection left, or a lock took too long. */
const PASSING_STATES = /^(08|53|57P)|^55P03$/;

/** Prisma has no code for these: they come straight from the connection pool. */
const POOL_MESSAGES = /^(timeout exceeded when trying to connect|Connection terminated|Query read timeout)/;

const postgresState = (error: Prisma.PrismaClientKnownRequestError) => {
  const adapterError = error.meta?.driverAdapterError as { cause?: { originalCode?: string } } | undefined;
  return adapterError?.cause?.originalCode ?? "";
};

const isUnavailable = (error: unknown) => {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // P1xxx is about reaching the database, P2024 and P2028 about waiting too long for it.
    return /^P1|^P2024$|^P2028$/.test(error.code) || PASSING_STATES.test(postgresState(error));
  }
  return error instanceof Error && POOL_MESSAGES.test(error.message);
};

/** The only way to the tracker's database. A database that is missing or down comes out as a WorkError. */
export const withWorkDatabase = async <T>(run: (db: PrismaClient) => Promise<T>): Promise<T> => {
  const client = getClient();
  try {
    return await run(client);
  } catch (error) {
    if (isUnavailable(error)) throw new WorkError("UNAVAILABLE", { cause: error });
    throw error;
  }
};

/** Everything inside is saved together or not at all. */
export const inWorkTransaction = <T>(run: (tx: WorkTransaction) => Promise<T>): Promise<T> =>
  withWorkDatabase((db) =>
    db.$transaction(async (tx) => {
      // Shorter than the 5 seconds Prisma gives a transaction, which can't interrupt a query that is waiting.
      await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
      return run(tx);
    }),
  );
