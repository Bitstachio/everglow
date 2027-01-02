/**
 * The Staff table against a real Postgres (docs/moderation.md §8): who the
 * migration copied into it, and what the database refuses about who closed a
 * report or banned someone. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 */
import { randomInt, randomUUID } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { Client } from "pg";
import {
  PlatformRole,
  Prisma,
  ReportActorRole,
  ReportClosedReason,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { createStaff } from "src/staff/create-staff";
import { cleanUp, createEvent, createUser, dbUrl, describeDbSuite, newClient } from "./helpers";

const SUB_PREFIX = "dbtest|staff|";

describeDbSuite("staff")("who closed a report or banned someone", () => {
  const prisma = newClient();
  const providerSub = `google-oauth2|${randomInt(1e12)}`;
  let staffId: string;
  let userId: string;
  let memberId: string;
  let eventId: string;

  beforeAll(async () => {
    ({ id: staffId } = await createStaff(prisma, { providerSub, name: "Db test", role: PlatformRole.MODERATOR }));
    userId = await createUser(prisma, SUB_PREFIX);
    memberId = await createUser(prisma, SUB_PREFIX);
    eventId = await createEvent(prisma);
  });

  afterAll(async () => {
    await cleanUp(prisma, [eventId], SUB_PREFIX);
    await prisma.staff.deleteMany({ where: { id: staffId } });
    await prisma.$disconnect();
  });

  const closeReport = (
    closedByRole: ReportActorRole | null,
    closer: Pick<Prisma.ReportUncheckedCreateInput, "resolvedById" | "resolvedByStaffId">,
  ) =>
    prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        targetType: ReportTargetType.MEMBER,
        reason: ReportReason.OTHER,
        status: ReportStatus.DISMISSED,
        // One closed before roles were saved has neither.
        closedReason: closedByRole && ReportClosedReason.DISMISSED,
        resolvedAt: new Date(),
        closedByRole,
        ...closer,
      },
    });

  const ban = (banner: Pick<Prisma.EventBanUncheckedCreateInput, "bannedById" | "bannedByStaffId">) =>
    prisma.eventBan.create({ data: { eventId, userId: memberId, ...banner } });

  afterEach(async () => {
    await prisma.report.deleteMany({ where: { eventId } });
    await prisma.eventBan.deleteMany({ where: { eventId } });
  });

  it("is a staff member for a report the platform closed", async () => {
    await expect(closeReport("PLATFORM", { resolvedByStaffId: staffId })).resolves.toMatchObject({
      resolvedByStaffId: staffId,
    });
  });

  it.each(["ORGANIZER", "SUBJECT"] as const)("is an app user for a report closed as %s", async (role) => {
    await expect(closeReport(role, { resolvedById: userId })).resolves.toMatchObject({ resolvedById: userId });
  });

  it("is never an app user for a report the platform closed", async () => {
    await expect(closeReport("PLATFORM", { resolvedById: userId })).rejects.toThrow(
      "Report_resolver_matches_role_check",
    );
  });

  it.each(["ORGANIZER", "PLATFORM", "SYSTEM", null] as const)(
    "is nobody any more for a report closed as %s, or nobody was ever saved",
    async (role) => {
      await expect(closeReport(role, {})).resolves.toMatchObject({ resolvedById: null, resolvedByStaffId: null });
    },
  );

  it.each(["ORGANIZER", "SUBJECT", "SYSTEM", null] as const)(
    "is never a staff member for a report closed as %s",
    async (role) => {
      await expect(closeReport(role, { resolvedByStaffId: staffId })).rejects.toThrow(
        "Report_resolver_matches_role_check",
      );
    },
  );

  it("is never both for a report", async () => {
    await expect(closeReport("PLATFORM", { resolvedById: userId, resolvedByStaffId: staffId })).rejects.toThrow(
      "Report_resolver_matches_role_check",
    );
  });

  it("is either one, or nobody any more, for a ban", async () => {
    for (const banner of [{ bannedById: userId }, { bannedByStaffId: staffId }, {}]) {
      const { id } = await ban(banner);
      await prisma.eventBan.delete({ where: { id } });
    }
  });

  it("is never both for a ban", async () => {
    await expect(ban({ bannedById: userId, bannedByStaffId: staffId })).rejects.toThrow("EventBan_one_banner_check");
  });

  it("keeps a staff member who decided something from being deleted", async () => {
    await ban({ bannedByStaffId: staffId });

    await expect(prisma.staff.delete({ where: { id: staffId } })).rejects.toMatchObject({ code: "P2003" });
  });

  it("refuses a second staff member with the same sign-in, and leaves the first as they were", async () => {
    await expect(createStaff(prisma, { providerSub, name: "Someone else", role: PlatformRole.ADMIN })).rejects.toThrow(
      "already",
    );
    await expect(prisma.staff.findUnique({ where: { providerSub } })).resolves.toMatchObject({
      id: staffId,
      name: "Db test",
      role: PlatformRole.MODERATOR,
    });
  });
});

const migrate = async (client: Client, name: string) => {
  const migration = readFileSync(join(__dirname, `../../prisma/migrations/${name}/migration.sql`), "utf8");
  // Its own BEGIN and COMMIT would end the transaction this is rolled back with.
  await client.query(migration.replace(/^(BEGIN|COMMIT);$/gm, ""));
};

// In a schema of its own, inside a transaction that is rolled back.
describeDbSuite("staff migration")("copying the people with a role", () => {
  const client = new Client({ connectionString: dbUrl });
  const [admin, unnamed, suspended, leaving, appUser] = Array.from({ length: 5 }, () => randomUUID());
  const SUSPENDED_AT = new Date("2026-12-01T10:00:00Z");

  const addUser = (id: string, role: string | null, { suspendedAt, deletionStartedAt }: Record<string, Date> = {}) =>
    client.query(`INSERT INTO "User" VALUES ($1, $2, $3, $4, $5)`, [
      id,
      `google-oauth2|${id}`,
      role,
      suspendedAt ?? null,
      deletionStartedAt ?? null,
    ]);

  beforeAll(async () => {
    await client.connect();
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA "staff_copy"`);
    await client.query(`SET LOCAL search_path TO "staff_copy"`);
    // As much of the tables as the migration touches.
    await client.query(`
      CREATE TYPE "PlatformRole" AS ENUM ('MODERATOR', 'ADMIN');
      CREATE TYPE "ReportActorRole" AS ENUM ('ORGANIZER', 'PLATFORM', 'SUBJECT', 'SYSTEM');
      CREATE TABLE "User" ("id" UUID PRIMARY KEY, "providerSub" VARCHAR(255) NOT NULL, "platformRole" "PlatformRole",
        "suspendedAt" TIMESTAMPTZ, "deletionStartedAt" TIMESTAMPTZ);
      CREATE TABLE "UserDetails" ("userId" UUID NOT NULL, "name" VARCHAR(255) NOT NULL);
      CREATE TABLE "Report" ("resolvedById" UUID, "closedByRole" "ReportActorRole");
      CREATE TABLE "EventBan" ("bannedById" UUID);
      CREATE TABLE "CarriedBan" ()`);

    await addUser(admin, "ADMIN");
    await client.query(`INSERT INTO "UserDetails" VALUES ($1, 'Alex Smith')`, [admin]);
    await addUser(unnamed, "MODERATOR");
    await addUser(suspended, "MODERATOR", { suspendedAt: SUSPENDED_AT });
    await addUser(leaving, "MODERATOR", { deletionStartedAt: new Date() });
    await addUser(appUser, null);

    await migrate(client, "20270101120000_add_staff");
  });

  afterAll(async () => {
    await client.query("ROLLBACK");
    await client.end();
  });

  const staffWith = async (id: string) => {
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT "providerSub", "name", "role", "disabledAt" IS NOT NULL AS "disabled" FROM "Staff" WHERE "id" = $1`,
      [id],
    );
    return rows;
  };

  it("keeps their id, sign-in, name and role", async () => {
    expect(await staffWith(admin)).toEqual([
      { providerSub: `google-oauth2|${admin}`, name: "Alex Smith", role: "ADMIN", disabled: false },
    ]);
  });

  it("names someone who never finished their profile", async () => {
    expect(await staffWith(unnamed)).toMatchObject([{ name: "Staff member", role: "MODERATOR", disabled: false }]);
  });

  it("doesn't let a suspended account back in", async () => {
    expect(await staffWith(suspended)).toMatchObject([{ disabled: true }]);
  });

  it("leaves out app users and accounts being deleted", async () => {
    expect([...(await staffWith(appUser)), ...(await staffWith(leaving))]).toEqual([]);
  });
});

// What happened between the copy and the release that lets in whoever is in "Staff".
describeDbSuite("staff sync migration")("bringing the staff up to the roles as they are now", () => {
  const client = new Client({ connectionString: dbUrl });
  const people = {
    unchanged: randomUUID(),
    promoted: randomUUID(),
    roleTaken: randomUUID(),
    suspendedSince: randomUUID(),
    suspensionLifted: randomUUID(),
    deletedSince: randomUUID(),
    cameBack: randomUUID(),
    roleGiven: randomUUID(),
    closedReports: randomUUID(),
    actedOnce: randomUUID(),
    organizer: randomUUID(),
  };
  /** Added with `pnpm run staff:create`, with no role on any account. */
  const [added, addedWhoUsesTheApp] = [randomUUID(), randomUUID()];
  const cameBackAs = randomUUID();

  const addUser = (id: string, role: string | null, { suspended = false, sub = id } = {}) =>
    client.query(`INSERT INTO "User" VALUES ($1, $2, $3, $4)`, [
      id,
      `google-oauth2|${sub}`,
      role,
      suspended ? new Date() : null,
    ]);
  const setUser = (id: string, set: string) => client.query(`UPDATE "User" SET ${set} WHERE "id" = $1`, [id]);

  beforeAll(async () => {
    await client.connect();
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA "staff_sync"`);
    await client.query(`SET LOCAL search_path TO "staff_sync"`);
    // As much of the tables as the migrations touch.
    await client.query(`
      CREATE TYPE "PlatformRole" AS ENUM ('MODERATOR', 'ADMIN');
      CREATE TYPE "ReportActorRole" AS ENUM ('ORGANIZER', 'PLATFORM', 'SUBJECT', 'SYSTEM');
      CREATE TABLE "User" ("id" UUID PRIMARY KEY, "providerSub" VARCHAR(255) NOT NULL, "platformRole" "PlatformRole",
        "suspendedAt" TIMESTAMP, "deletionStartedAt" TIMESTAMP);
      CREATE TABLE "UserDetails" ("userId" UUID NOT NULL, "name" VARCHAR(255) NOT NULL);
      CREATE TABLE "Report" ("resolvedById" UUID, "closedByRole" "ReportActorRole");
      CREATE TABLE "EventBan" ("bannedById" UUID);
      CREATE TABLE "CarriedBan" ();
      CREATE TABLE "DeletedProviderSub" ("formerUserId" UUID NOT NULL);
      CREATE TABLE "AdminAuditEntry" ("actorId" UUID NOT NULL)`);

    for (const person of [
      "unchanged",
      "promoted",
      "roleTaken",
      "suspendedSince",
      "deletedSince",
      "cameBack",
    ] as const) {
      await addUser(people[person], "MODERATOR");
    }
    await addUser(people.suspensionLifted, "MODERATOR", { suspended: true });
    for (const person of ["roleGiven", "closedReports", "actedOnce", "organizer"] as const) {
      await addUser(people[person], null);
    }
    await migrate(client, "20270101120000_add_staff");

    for (const id of [added, addedWhoUsesTheApp]) {
      await client.query(
        `INSERT INTO "Staff" ("id", "providerSub", "name", "role", "updatedAt") VALUES ($1, $2, 'Added', 'ADMIN', now())`,
        [id, `google-oauth2|${id}`],
      );
    }
    await addUser(randomUUID(), null, { sub: addedWhoUsesTheApp });
    await setUser(people.promoted, `"platformRole" = 'ADMIN'`);
    await setUser(people.roleTaken, `"platformRole" = NULL`);
    await setUser(people.suspendedSince, `"suspendedAt" = now()`);
    await setUser(people.suspensionLifted, `"suspendedAt" = NULL`);
    await setUser(people.roleGiven, `"platformRole" = 'MODERATOR'`);
    for (const id of [people.deletedSince, people.cameBack]) {
      await client.query(`DELETE FROM "User" WHERE "id" = $1`, [id]);
      await client.query(`INSERT INTO "DeletedProviderSub" VALUES ($1)`, [id]);
    }
    await addUser(cameBackAs, "ADMIN", { sub: people.cameBack });
    await client.query(
      `INSERT INTO "Report" ("resolvedById", "closedByRole") VALUES ($1, 'PLATFORM'), ($2, 'ORGANIZER')`,
      [people.closedReports, people.organizer],
    );
    await client.query(`INSERT INTO "AdminAuditEntry" VALUES ($1)`, [people.actedOnce]);

    await migrate(client, "20270102120000_sync_staff");
  });

  afterAll(async () => {
    await client.query("ROLLBACK");
    await client.end();
  });

  const staffWith = async (id: string) => {
    const { rows } = await client.query<{ role: string; disabled: boolean }>(
      `SELECT "role", "disabledAt" IS NOT NULL AS "disabled" FROM "Staff" WHERE "id" = $1`,
      [id],
    );
    return rows[0];
  };

  it.each([
    ["has the same role still", people.unchanged, { role: "MODERATOR", disabled: false }],
    ["has another role", people.promoted, { role: "ADMIN", disabled: false }],
    ["had their suspension lifted", people.suspensionLifted, { role: "MODERATOR", disabled: false }],
    ["was given a role", people.roleGiven, { role: "MODERATOR", disabled: false }],
    ["deleted their account, and has a role on a new one", people.cameBack, { role: "ADMIN", disabled: false }],
    ["was added as staff", added, { role: "ADMIN", disabled: false }],
    ["was added as staff, and uses the app with no role", addedWhoUsesTheApp, { role: "ADMIN", disabled: false }],
  ])("lets in who %s", async (_who, id, expected) => {
    expect(await staffWith(id)).toEqual(expected);
  });

  it.each([
    ["lost their role", people.roleTaken],
    ["was suspended", people.suspendedSince],
    ["deleted their account", people.deletedSince],
    ["closed a report before there were staff", people.closedReports],
    ["is in the audit log from before there were staff", people.actedOnce],
  ])("keeps out, by name, who %s", async (_who, id) => {
    expect(await staffWith(id)).toMatchObject({ disabled: true });
  });

  it("makes no staff of an organizer who closed a report, nor a second one of a returning account", async () => {
    expect([await staffWith(people.organizer), await staffWith(cameBackAs)]).toEqual([undefined, undefined]);
  });
});

describeDbSuite("platform role migration")("moving the platform's old verdicts to the staff who gave them", () => {
  const client = new Client({ connectionString: dbUrl });
  const people = { copied: randomUUID(), added: randomUUID(), missed: randomUUID(), organizer: randomUUID() };
  /** Staff who were added have another id here than in the app. */
  const addedStaffId = randomUUID();
  const closedBy = (name: keyof typeof people | "nobody") => resolverOf.get(name);
  const resolverOf = new Map<string, { user: string | null; staff: string | null }>();

  beforeAll(async () => {
    await client.connect();
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA "staff_roles"`);
    await client.query(`SET LOCAL search_path TO "staff_roles"`);
    // As much of the tables as the migrations touch.
    await client.query(`
      CREATE TYPE "PlatformRole" AS ENUM ('MODERATOR', 'ADMIN');
      CREATE TYPE "ReportActorRole" AS ENUM ('ORGANIZER', 'PLATFORM', 'SUBJECT', 'SYSTEM');
      CREATE TABLE "User" ("id" UUID PRIMARY KEY, "providerSub" VARCHAR(255) NOT NULL, "platformRole" "PlatformRole",
        "suspendedAt" TIMESTAMP, "deletionStartedAt" TIMESTAMP);
      CREATE TABLE "UserDetails" ("userId" UUID NOT NULL, "name" VARCHAR(255) NOT NULL);
      CREATE TABLE "Report" ("name" TEXT, "resolvedById" UUID REFERENCES "User" ON DELETE SET NULL,
        "closedByRole" "ReportActorRole");
      CREATE TABLE "EventBan" ("bannedById" UUID);
      CREATE TABLE "CarriedBan" ()`);
    for (const [name, id] of Object.entries(people)) {
      await client.query(`INSERT INTO "User" VALUES ($1, $2, $3)`, [
        id,
        `google-oauth2|${id}`,
        name === "copied" ? "ADMIN" : null,
      ]);
    }
    await migrate(client, "20270101120000_add_staff");
    await client.query(
      `INSERT INTO "Staff" ("id", "providerSub", "name", "role", "updatedAt") VALUES ($1, $2, 'Added', 'ADMIN', now())`,
      [addedStaffId, `google-oauth2|${people.added}`],
    );
    for (const [name, id] of [...Object.entries(people), ["nobody", null]]) {
      await client.query(`INSERT INTO "Report" VALUES ($1, $2, $3)`, [
        name,
        id,
        name === "organizer" ? "ORGANIZER" : "PLATFORM",
      ]);
    }

    await migrate(client, "20270102130000_drop_platform_role");

    const { rows } = await client.query<{ name: string; user: string | null; staff: string | null }>(
      `SELECT "name", "resolvedById" AS "user", "resolvedByStaffId" AS "staff" FROM "Report"`,
    );
    for (const { name, user, staff } of rows) resolverOf.set(name, { user, staff });
  });

  afterAll(async () => {
    await client.query("ROLLBACK");
    await client.end();
  });

  it("names them by their staff id, whether or not it is the one they have in the app", () => {
    expect(closedBy("copied")).toEqual({ user: null, staff: people.copied });
    expect(closedBy("added")).toEqual({ user: null, staff: addedStaffId });
  });

  it("names someone the earlier copies missed, without letting them in", async () => {
    expect(closedBy("missed")).toEqual({ user: null, staff: people.missed });
    const { rows } = await client.query(`SELECT "disabledAt" IS NULL AS "in" FROM "Staff" WHERE "id" = $1`, [
      people.missed,
    ]);
    expect(rows).toEqual([{ in: false }]);
  });

  it("leaves an organizer's verdict with them, and one whose account is gone with nobody", async () => {
    expect(closedBy("organizer")).toEqual({ user: people.organizer, staff: null });
    expect(closedBy("nobody")).toEqual({ user: null, staff: null });
    const { rows } = await client.query(`SELECT 1 FROM "Staff" WHERE "id" = $1`, [people.organizer]);
    expect(rows).toEqual([]);
  });
});
