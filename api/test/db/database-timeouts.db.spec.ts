/**
 * What the connection pool does when the database stops answering, against a
 * real Postgres behind a wire that can go silent. The limits are shortened
 * here. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 */
import { type AddressInfo, connect, createServer, type Server, type Socket } from "node:net";
import { ConfigService } from "@nestjs/config";
import { DATABASE_CONNECT_TIMEOUT_MS, DATABASE_QUERY_TIMEOUT_MS } from "src/prisma/database-pool.constants";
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
