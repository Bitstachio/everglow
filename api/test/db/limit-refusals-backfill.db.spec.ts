/**
 * What the migration that added the plan version and limit value to
 * LimitRefusalDay did to the rows already there: filled in what was certain,
 * and left the rest null. Runs both migrations of the table in a schema of its
 * own, inside a transaction that is rolled back. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 */
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { Client } from "pg";
import { dbUrl, describeDbSuite } from "./helpers";

const migration = (name: string) =>
  readFileSync(join(__dirname, "../../prisma/migrations", name, "migration.sql"), "utf8");

const DAY = "2026-12-21";
const STORAGE = 3_221_225_472n;

describeDbSuite("limit refusals backfill")("filling in the refusals counted before their terms were", () => {
  const client = new Client({ connectionString: dbUrl });
  const [v1, v2] = [randomUUID(), randomUUID()];
  const [onV1, onV2, withBonus, deleted] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];

  /** One more refusal, as the API from before the migration writes it. */
  const countAsBefore = (limit: string, eventId: string | null) =>
    client.query(
      eventId === null
        ? `INSERT INTO "LimitRefusalDay" AS c ("day", "limit", "count") VALUES ($1, $2, 1)
           ON CONFLICT ("day", "limit") WHERE "eventId" IS NULL DO UPDATE SET "count" = c."count" + 1`
        : `INSERT INTO "LimitRefusalDay" AS c ("day", "limit", "eventId", "count") VALUES ($1, $2, $3, 1)
           ON CONFLICT ("day", "limit", "eventId") DO UPDATE SET "count" = c."count" + 1`,
      eventId === null ? [DAY, limit] : [DAY, limit, eventId],
    );

  const termsOf = async (limit: string, eventId: string | null) => {
    const { rows } = await client.query<{ planId: string | null; limitValue: string | null; count: number }>(
      `SELECT "planId", "limitValue", "count" FROM "LimitRefusalDay"
       WHERE "limit" = $1 AND "eventId" IS NOT DISTINCT FROM $2`,
      [limit, eventId],
    );
    return rows.map((row) => ({ ...row, limitValue: row.limitValue === null ? null : BigInt(row.limitValue) }));
  };

  beforeAll(async () => {
    await client.connect();
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA "refusals_backfill"`);
    await client.query(`SET LOCAL search_path TO "refusals_backfill"`);
    // As much of the two tables as the migration reads.
    await client.query(`
      CREATE TABLE "Plan" ("id" UUID PRIMARY KEY, "memberLimit" INTEGER, "storageLimitBytes" BIGINT);
      CREATE TABLE "Event" ("id" UUID PRIMARY KEY, "planId" UUID NOT NULL, "bonusStorageBytes" BIGINT NOT NULL)`);
    await client.query(migration("20261221210000_add_limit_refusals"));

    // Different member limits, to see that each event gets its own version's.
    await client.query(`INSERT INTO "Plan" VALUES ($1, 30, $3), ($2, 45, $3)`, [v1, v2, STORAGE.toString()]);
    await client.query(`INSERT INTO "Event" VALUES ($1, $4, 0), ($2, $5, 0), ($3, $5, 1024)`, [
      onV1,
      onV2,
      withBonus,
      v1,
      v2,
    ]);
    await countAsBefore("ACTIVE_EVENTS", null);
    await countAsBefore("ACTIVE_EVENTS", null);
    for (const eventId of [onV1, onV2, withBonus, deleted]) {
      await countAsBefore("EVENT_MEMBERS", eventId);
      await countAsBefore("EVENT_STORAGE", eventId);
    }

    await client.query(migration("20261221230000_add_refusal_plan_and_limit"));
  });

  afterAll(async () => {
    await client.query("ROLLBACK");
    await client.end();
  });

  it("gives an account's refusals the limit of two, and no plan version", async () => {
    expect(await termsOf("ACTIVE_EVENTS", null)).toEqual([{ planId: null, limitValue: 2n, count: 2 }]);
  });

  it.each([
    ["the first version", onV1, v1, 30n],
    ["another version", onV2, v2, 45n],
  ])("gives an event on %s that version and its limits", async (_, eventId, planId, memberLimit) => {
    expect(await termsOf("EVENT_MEMBERS", eventId)).toEqual([{ planId, limitValue: memberLimit, count: 1 }]);
    expect(await termsOf("EVENT_STORAGE", eventId)).toEqual([{ planId, limitValue: STORAGE, count: 1 }]);
  });

  it("leaves the storage limit out for an event with a bonus, which it may not have had yet", async () => {
    expect(await termsOf("EVENT_MEMBERS", withBonus)).toEqual([{ planId: v2, limitValue: 45n, count: 1 }]);
    expect(await termsOf("EVENT_STORAGE", withBonus)).toEqual([{ planId: v2, limitValue: null, count: 1 }]);
  });

  it("leaves both out for a deleted event", async () => {
    expect(await termsOf("EVENT_MEMBERS", deleted)).toEqual([{ planId: null, limitValue: null, count: 1 }]);
    expect(await termsOf("EVENT_STORAGE", deleted)).toEqual([{ planId: null, limitValue: null, count: 1 }]);
  });

  it("refuses the old way of counting, which the running API then logs as not counted", async () => {
    for (const eventId of [null, onV1]) {
      await client.query("SAVEPOINT old_api");
      await expect(countAsBefore(eventId ? "EVENT_MEMBERS" : "ACTIVE_EVENTS", eventId)).rejects.toMatchObject({
        code: "42P10",
      });
      await client.query("ROLLBACK TO SAVEPOINT old_api");
    }
  });
});
