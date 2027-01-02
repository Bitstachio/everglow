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

  it("can still be the app user behind a platform verdict, as the API saves it today", async () => {
    await expect(closeReport("PLATFORM", { resolvedById: userId })).resolves.toMatchObject({ resolvedById: userId });
  });

  it.each(["ORGANIZER", "SUBJECT", "SYSTEM", null] as const)(
    "is never a staff member for a report closed as %s",
    async (role) => {
      await expect(closeReport(role, { resolvedByStaffId: staffId })).rejects.toThrow("Report_staff_resolver_check");
    },
  );

  it("is never both for a report", async () => {
    await expect(closeReport("PLATFORM", { resolvedById: userId, resolvedByStaffId: staffId })).rejects.toThrow(
      "Report_staff_resolver_check",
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

    const migration = readFileSync(
      join(__dirname, "../../prisma/migrations/20270101120000_add_staff/migration.sql"),
      "utf8",
    );
    // Its own BEGIN and COMMIT would end the transaction this is rolled back with.
    await client.query(migration.replace(/^(BEGIN|COMMIT);$/gm, ""));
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
