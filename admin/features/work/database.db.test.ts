import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, inject, it, vi } from "vitest";
import { inWorkTransaction, withWorkDatabase } from "@/features/work/database";
import type { Prisma } from "@/features/work/generated/client";

const person = { kind: "PERSON", name: "Sam Reyes", handle: "sam.r", access: "WORK_ONLY" } as const;
const agent = { kind: "AGENT", name: "Claude", handle: "claude" } as const;

const insert = (data: Prisma.MemberCreateInput) => withWorkDatabase((db) => db.member.create({ data }));
const countMembers = () => withWorkDatabase((db) => db.member.count());

describe("the migrations", () => {
  it("build what schema.prisma describes", () => {
    const compare = ["migrate", "diff", "--from-config-datasource", "--to-schema=prisma/schema.prisma", "--exit-code"];
    // Fails, printing the difference, when someone changed one without the other.
    execFileSync("node_modules/.bin/prisma", compare, {
      env: { ...process.env, WORK_DATABASE_URL: inject("workDatabaseUrl") },
      stdio: ["ignore", "inherit", "inherit"],
    });
  });
});

describe("a time", () => {
  // Read as a number, because Prisma takes the same hours off again when it reads what it stored wrongly.
  const storedAt = async (id: string) => {
    const [row] = await withWorkDatabase(
      (db) => db.$queryRaw<{ ms: number }[]>`
        SELECT (extract(epoch FROM "createdAt") * 1000)::float8 AS ms FROM "Member" WHERE "id" = ${id}::uuid`,
    );
    return row?.ms;
  };

  it("is stored as it is, although this user's time zone is Toronto", async () => {
    const [role] = await withWorkDatabase(
      (db) => db.$queryRaw<{ setting: string[] }[]>`
        SELECT setconfig AS setting FROM pg_db_role_setting WHERE setrole = current_user::regrole`,
    );
    expect(role?.setting).toContain("TimeZone=America/Toronto");

    const createdAt = new Date("2026-12-21T10:00:00.123Z");
    const { id } = await insert({ ...person, createdAt });
    expect(await storedAt(id)).toBe(createdAt.getTime());
  });

  it("that Postgres sets itself is read as it is", async () => {
    const { id, createdAt } = await insert(person);
    expect(await storedAt(id)).toBe(createdAt.getTime());
  });

  it("stays right on every connection of the pool", async () => {
    const zones = await Promise.all(
      [1, 2, 3, 4, 5, 6].map(() =>
        inWorkTransaction(
          (tx) => tx.$queryRaw<{ zone: string }[]>`
          SELECT current_setting('TimeZone') AS zone, pg_sleep(0.05)::text`,
        ),
      ),
    );
    expect(new Set(zones.map(([row]) => row?.zone))).toEqual(new Set(["UTC"]));
  });
});

describe("after a pause in which the database hung up", () => {
  /** Nothing else of this process runs meanwhile, as when Vercel pauses a server, so nobody here hears it hang up. */
  const pause = () => {
    execFileSync("node_modules/.bin/prisma", ["db", "execute", "--stdin"], {
      env: { ...process.env, WORK_DATABASE_URL: inject("workDatabaseUrl") },
      input: `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
        WHERE datname = current_database() AND usename = current_user AND pid <> pg_backend_pid()`,
      stdio: ["pipe", "ignore", "inherit"],
    });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 10 * 60 * 1000 });
  };
  const useEveryConnection = () =>
    Promise.all([1, 2, 3, 4, 5].map(() => withWorkDatabase((db) => db.$queryRaw`SELECT pg_sleep(0.05)::text`)));

  afterEach(() => vi.useRealTimers());

  it("reads", async () => {
    await useEveryConnection();
    pause();
    expect(await countMembers()).toBe(0);
  });

  it("saves, once", async () => {
    await useEveryConnection();
    pause();
    await inWorkTransaction((tx) => tx.member.create({ data: person }));
    expect(await countMembers()).toBe(1);
  });

  it("answers several at once", async () => {
    await useEveryConnection();
    pause();
    await expect(useEveryConnection()).resolves.toHaveLength(5);
  });
});

describe("a transaction", () => {
  it("saves nothing when a later step fails", async () => {
    const failing = inWorkTransaction(async (tx) => {
      await tx.member.create({ data: person });
      throw new Error("a later step");
    });
    await expect(failing).rejects.toThrow("a later step");
    expect(await countMembers()).toBe(0);
  });

  it("gives each of several queries sent together its own answer, also when the last one fails", async () => {
    await inWorkTransaction(async (tx) => {
      const [slow, quick, wrong] = await Promise.allSettled([
        tx.$queryRaw`SELECT 1 AS place, pg_sleep(0.05)::text`,
        tx.$queryRaw`SELECT 2 AS place`,
        tx.$queryRaw`SELECT 1 / 0`,
      ]);
      expect(slow).toMatchObject({ status: "fulfilled", value: [{ place: 1 }] });
      expect(quick).toMatchObject({ status: "fulfilled", value: [{ place: 2 }] });
      expect(wrong).toMatchObject({ status: "rejected", reason: { message: expect.stringContaining("division") } });
    });
  });

  it("stops waiting for a lock someone else holds", async () => {
    const lock = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(1)`;
    const waiting = inWorkTransaction(async (holder) => {
      await lock(holder);
      await inWorkTransaction(lock);
    });
    await expect(waiting).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });
});

describe("a lost connection", () => {
  it("is reported as unavailable, and the next question gets a new one", async () => {
    const cutOff = withWorkDatabase((db) => db.$queryRaw`SELECT pg_terminate_backend(pg_backend_pid())`);
    await expect(cutOff).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(await countMembers()).toBe(0);
  });
});

describe("a member", () => {
  it("is a person with access, or an agent without", async () => {
    await insert(person);
    await insert(agent);
    expect(await countMembers()).toBe(2);
  });

  it.each([
    ["a person without access", { ...person, access: null }],
    ["an agent with access", { ...agent, access: "WORK_ONLY" as const }],
    ["an agent that can sign in", { ...agent, authSubject: "google-oauth2|sample" }],
    ["a handle with a capital", { ...person, handle: "Sam" }],
    ["a handle with a space", { ...person, handle: "sam reyes" }],
    ["a handle that ends a sentence", { ...person, handle: "sam." }],
  ])("can't be %s", async (_, data) => {
    await expect(insert(data)).rejects.toThrow("_check");
  });
});
