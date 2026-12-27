/**
 * What the connection pool does when the database stops answering, against a
 * real Postgres behind a wire that can go silent. The limits are shortened
 * here. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 */
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Server, type Socket } from "node:net";
import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PinoLogger } from "nestjs-pino";
import { PrismaClient } from "generated/prisma/client";
import { databasePool } from "src/prisma/database-pool";
import { DATABASE_CONNECT_TIMEOUT_MS, DATABASE_QUERY_TIMEOUT_MS } from "src/prisma/database-pool.constants";
import { DATABASE_CHECK_TIMEOUT_MS, DatabaseHealthService } from "src/health/database-health.service";
import { PrismaService } from "src/prisma/prisma.service";
import { dbUrl, describeDbSuite } from "./helpers";

jest.mock("src/prisma/database-pool.constants", () => ({
  DATABASE_CONNECT_TIMEOUT_MS: 1_000,
  DATABASE_QUERY_TIMEOUT_MS: 4_000,
}));

const SLACK_MS = 1_000;

/** Passes bytes to the database until `silence()`: connections open by then stay open and never answer. */
const silenceableWire = async (target: URL) => {
  const sockets = new Set<Socket>();
  let silenced = new Set<Socket>();
  const server: Server = createServer((client) => {
    const upstream = connect(Number(target.port || 5432), target.hostname);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on("error", () => undefined);
      socket.on("close", () => {
        client.destroy();
        upstream.destroy();
      });
    }
    client.on("data", (data) => silenced.has(client) || upstream.write(data));
    upstream.on("data", (data) => silenced.has(client) || client.write(data));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    silence: () => (silenced = new Set(sockets)),
    /** Once the pool has dropped every connection that went silent. */
    silentOnesClosed: () =>
      Promise.all([...silenced].filter(({ closed }) => !closed).map((socket) => once(socket, "close"))),
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
};

describeDbSuite("database timeouts")("a database that stops answering", () => {
  let wire: Awaited<ReturnType<typeof silenceableWire>>;
  let prisma: PrismaService;

  beforeEach(async () => {
    const url = new URL(dbUrl as string);
    wire = await silenceableWire(new URL(url));
    url.hostname = "127.0.0.1";
    url.port = String(wire.port);
    prisma = new PrismaService({ getOrThrow: () => url.toString() } as unknown as ConfigService);
  });

  afterEach(async () => {
    wire.close();
    await prisma.$disconnect();
  });

  const timed = async (work: Promise<unknown>) => {
    const startedAt = Date.now();
    const error = await work.then(
      () => null,
      (reason: unknown) => reason,
    );
    return { error, ms: Date.now() - startedAt };
  };

  it("replaces connections that went silent, so later requests work again", async () => {
    await prisma.$queryRaw`SELECT 1`;
    wire.silence();

    const stuck = await timed(prisma.$queryRaw`SELECT 1`);
    expect(stuck.error).not.toBeNull();
    expect(stuck.ms).toBeLessThan(DATABASE_QUERY_TIMEOUT_MS + SLACK_MS);

    await expect(prisma.$queryRaw`SELECT 1 AS one`).resolves.toEqual([{ one: 1 }]);
  });

  it("tells the uptime check that it doesn't answer, before the query itself gives up", async () => {
    const logger = { setContext: jest.fn(), info: jest.fn(), error: jest.fn() } as unknown as PinoLogger;
    await expect(new DatabaseHealthService(prisma, logger).isAnswering()).resolves.toBe(true);
    wire.silence();

    const startedAt = Date.now();
    await expect(new DatabaseHealthService(prisma, logger).isAnswering()).resolves.toBe(false);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(DATABASE_CHECK_TIMEOUT_MS - 50);
    expect(Date.now() - startedAt).toBeLessThan(DATABASE_QUERY_TIMEOUT_MS);
  });

  it("never hands a request the connection of a transaction that may still be open", async () => {
    const one = new PrismaClient({ adapter: new PrismaPg({ ...databasePool(dbUrl as string), max: 1 }) });
    const lock = "SELECT pg_advisory_xact_lock(742001)";
    await prisma.$executeRaw`CREATE TABLE "timeout_probe" ("who" text)`;
    try {
      let release = () => undefined as void;
      const holder = prisma.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(lock);
          await new Promise<void>((resolve) => (release = resolve));
        },
        { timeout: 60_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 300));

      // Waits for the lock past the query limit, and runs out of time itself before that.
      const stuck = await timed(
        one.$transaction(
          async (tx) => {
            await tx.$executeRaw`INSERT INTO "timeout_probe" VALUES ('stuck')`;
            await tx.$executeRawUnsafe(lock);
          },
          { timeout: 500 },
        ),
      );
      expect(stuck.error).not.toBeNull();
      release();
      await holder;

      await one.$executeRaw`INSERT INTO "timeout_probe" VALUES ('next')`;
      await expect(prisma.$queryRaw`SELECT "who" FROM "timeout_probe"`).resolves.toEqual([{ who: "next" }]);
    } finally {
      await one.$disconnect();
      await prisma.$executeRaw`DROP TABLE "timeout_probe"`;
    }
  });

  it("survives losing the connection of a transaction that then runs out of time", async () => {
    const unhandled = jest.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const cut = prisma.$transaction(
        async (tx) => {
          const [row] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
          await prisma.$queryRaw`SELECT pg_terminate_backend(${row.pid}::int)::text`;
          await new Promise((resolve) => setTimeout(resolve, 600));
        },
        { timeout: 300 },
      );
      await expect(cut).rejects.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(unhandled).not.toHaveBeenCalled();
      await expect(prisma.$queryRaw`SELECT 1 AS one`).resolves.toEqual([{ one: 1 }]);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("survives a database that goes silent while transactions run and start", async () => {
    const unhandled = jest.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const starting: ReturnType<typeof timed>[] = [];
      const running = await timed(
        prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT 1`;
            // Opens a second connection and leaves it idle, for the transaction that starts in the silence.
            await prisma.$queryRaw`SELECT 1`;
            wire.silence();
            starting.push(
              timed(prisma.$transaction((other) => other.$queryRaw`SELECT 1`, { maxWait: 300, timeout: 500 })),
            );
            await tx.$queryRaw`SELECT 1`;
          },
          { timeout: 500 },
        ),
      );
      expect(running.error).not.toBeNull();
      expect(running.ms).toBeLessThan(DATABASE_QUERY_TIMEOUT_MS + SLACK_MS);
      const [started] = await Promise.all(starting);
      expect(started.error).not.toBeNull();
      // Both were in use, so both are dropped for not answering, well before the pool would drop them for being idle.
      const dropped = await timed(wire.silentOnesClosed());
      expect(dropped.ms).toBeLessThan(SLACK_MS);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(unhandled).not.toHaveBeenCalled();
      await expect(prisma.$queryRaw`SELECT 1 AS one`).resolves.toEqual([{ one: 1 }]);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("fails a request that gets no connection, instead of letting it wait without end", async () => {
    // `then` starts each query: a Prisma query runs only once something waits for it.
    const ended = () => undefined;
    const busy = Array.from({ length: 10 }, () =>
      prisma.$executeRaw`SELECT pg_sleep(${DATABASE_CONNECT_TIMEOUT_MS / 1000 + 2})`.then(ended, ended),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));

    const waiting = await timed(prisma.$queryRaw`SELECT 1`);
    expect(waiting.error).not.toBeNull();
    expect(waiting.ms).toBeLessThan(DATABASE_CONNECT_TIMEOUT_MS + SLACK_MS);

    await Promise.all(busy);
    await expect(prisma.$queryRaw`SELECT 1 AS one`).resolves.toEqual([{ one: 1 }]);
  });
});
