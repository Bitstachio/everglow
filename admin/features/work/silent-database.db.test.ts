import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { inWorkTransaction, withWorkDatabase } from "@/features/work/database";

const person = { kind: "PERSON", name: "Sam Reyes", handle: "sam.r", access: "WORK_ONLY" } as const;
const store = globalThis as { workDatabase?: { $disconnect: () => Promise<void> } };

/** Passes everything on to the database, until the connections that are open go silent: nothing closes, nothing answers. */
const startWire = async () => {
  const target = new URL(inject("workDatabaseUrl"));
  const open = new Set<Socket>();
  const silent = new Set<Socket>();
  /** The next message with this in it still reaches the database, but nothing comes back. */
  let last: string | undefined;

  const server = createServer((client) => {
    const database = connect(Number(target.port || 5432), target.hostname);
    open.add(client);
    for (const socket of [client, database]) {
      socket.on("error", () => {});
      socket.on("close", () => {
        open.delete(client);
        client.destroy();
        database.destroy();
      });
    }
    client.on("data", (data) => {
      if (silent.has(client)) return;
      if (last && data.includes(last)) silent.add(client);
      database.write(data);
    });
    database.on("data", (data) => silent.has(client) || client.write(data));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const url = new URL(target);
  url.host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: url.toString(),
    silence: () => open.forEach((socket) => silent.add(socket)),
    silenceAt: (text: string) => (last = text),
    stillOpen: () => [...silent].filter((socket) => open.has(socket)).length,
    stop: () => {
      open.forEach((socket) => socket.destroy());
      server.close();
    },
  };
};

const reconnect = async () => {
  await store.workDatabase?.$disconnect();
  delete store.workDatabase;
};

const useEveryConnection = () =>
  Promise.all([1, 2, 3, 4, 5].map(() => withWorkDatabase((db) => db.$queryRaw`SELECT pg_sleep(0.05)::text`)));
const findNames = async () => (await withWorkDatabase((db) => db.member.findMany())).map(({ name }) => name);
const save = (name: string, handle: string) =>
  inWorkTransaction((tx) => tx.member.create({ data: { ...person, name, handle } }));

/** Every wait ten times shorter, so that the limits still end in their real order. */
const hurry = () => {
  const start = globalThis.setTimeout;
  const quick = (run: () => void, ms = 0) => start(run, ms / 10);
  vi.spyOn(globalThis, "setTimeout").mockImplementation(quick as typeof setTimeout);
};

describe("when open connections go silent", () => {
  let wire: Awaited<ReturnType<typeof startWire>>;

  beforeEach(async () => {
    wire = await startWire();
    await reconnect();
    vi.stubEnv("WORK_DATABASE_URL", wire.url);
    await useEveryConnection();
    hurry();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    wire.stop();
    await reconnect();
  });

  it("stops waiting, and the next request works", async () => {
    wire.silence();
    const reads = await Promise.allSettled([1, 2, 3, 4, 5].map(findNames));
    expect(reads).toMatchObject(Array(5).fill({ status: "rejected", reason: { code: "UNAVAILABLE" } }));
    expect(await findNames()).toEqual([]);
  });

  it("never uses a transaction's connection again", async () => {
    wire.silenceAt("INSERT");
    await expect(save("Sam Reyes", "sam.r")).rejects.toMatchObject({ code: "UNAVAILABLE" });
    await expect.poll(wire.stillOpen).toBe(0);
    wire.silenceAt("");
    await save("Dana Okafor", "dana");
    expect(await findNames()).toEqual(["Dana Okafor"]);
  });

  it("calls a save uncertain when only its answer was lost", async () => {
    wire.silenceAt("COMMIT");
    await expect(save("Sam Reyes", "sam.r")).rejects.toMatchObject({ code: "UNAVAILABLE" });
    wire.silenceAt("");
    expect(await findNames()).toEqual(["Sam Reyes"]);
  });
});
