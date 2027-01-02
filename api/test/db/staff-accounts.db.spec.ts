/**
 * Staff and app users are in two tables, so a moderator who uses the app has
 * two ids with one sign-in (docs/moderation.md §8). The other suites give both
 * the same id, as everyone has who had the role on their account; here they
 * differ, so a rule that compares the wrong one fails. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * holding no moderators. It creates its own people and events and deletes them
 * afterwards. S3, push notifications and the logger are stubs.
 */
import { AccessLevel, Prisma, ReportReason, ReportTargetType } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { recordAdminAction } from "src/moderation/admin-audit";
import { isModeratorReport } from "src/moderation/moderator-reports";
import { isNobodyFree } from "src/moderation/own-case";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { findAccountIdsOf, findTeamAccountIds } from "src/moderation/platform-team";
import { AccountLookupService } from "src/moderation/platform/account-lookup.service";
import { AdminAuditLogService } from "src/moderation/platform/admin-audit-log.service";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { ReportsService } from "src/moderation/reports.service";
import { hashProviderSub } from "src/users/deleted-provider-sub";
import {
  accountDeletionOn,
  addMember,
  cleanUp,
  createEvent,
  createModerator,
  createUser,
  describeDbSuite,
  newClient,
  outcomeOf,
  quietLogger,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|staffaccounts|";

describeDbSuite("staff accounts")("staff and their own app accounts (Postgres)", () => {
  const prisma = newClient();
  const logger = quietLogger() as never;
  const eventIds: string[] = [];
  let eventId: string;
  /** A moderator who uses the app, and their account there. */
  let staffId: string;
  let accountId: string;
  /** A moderator who doesn't. */
  let colleagueId: string;
  let reporterId: string;
  let memberId: string;

  const s3 = { deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })) } as never;
  const config = { getOrThrow: () => 365 } as never;
  const evidence = new EvidenceService(prisma as never, s3, config, logger, {
    removeCopies: () => Promise.resolve([]),
    findReportsWithCopiesLeft: () => Promise.resolve([]),
  } as never);
  const purge = { purgeObjects: jest.fn() } as never;
  const reports = new ReportsService(
    prisma as never,
    new AbilityFactory(prisma as never),
    new PhotoVisibilityService(prisma as never),
    s3,
    purge,
    evidence,
    {
      notify: jest.fn().mockResolvedValue(0),
      notifyPhotoRemoved: jest.fn().mockResolvedValue(0),
      notifyReportToCheck: jest.fn().mockResolvedValue(0),
      kick: jest.fn(),
    } as never,
    config,
    logger,
  );
  const enforcement = new PlatformEnforcementService(prisma as never, s3, evidence, purge, logger);
  const moderation = new PlatformModerationService(prisma as never, s3, evidence, logger);
  const accounts = new AccountLookupService(prisma as never, logger);
  const auditLog = new AdminAuditLogService(prisma as never, logger);
  const deletion = accountDeletionOn(prisma);

  const newReport = async (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        reporterId,
        targetType: ReportTargetType.MEMBER,
        reportedUserId: memberId,
        reason: ReportReason.OTHER,
        ...data,
      },
    });
    return id;
  };
  const find = (id: string) => prisma.report.findUniqueOrThrow({ where: { id } });
  const dismiss = (reportId: string, by: string) => outcomeOf(reports.resolveAsPlatform(reportId, by, "DISMISS"));

  beforeAll(async () => {
    await cleanUp(prisma, [], SUB_PREFIX);
    // Another suite's leftover would count as a moderator who can act.
    expect(await prisma.staff.count({ where: { disabledAt: null } })).toBe(0);
  });

  beforeEach(async () => {
    eventId = await createEvent(prisma);
    eventIds.push(eventId);
    accountId = await createUser(prisma, SUB_PREFIX);
    const staff = await createModerator(prisma, SUB_PREFIX);
    staffId = staff.id;
    await prisma.user.update({ where: { id: accountId }, data: { providerSub: staff.providerSub } });
    ({ id: colleagueId } = await createModerator(prisma, SUB_PREFIX));
    await addMember(prisma, eventId, await createUser(prisma, SUB_PREFIX), AccessLevel.ORGANIZER);
    reporterId = await createUser(prisma, SUB_PREFIX);
    memberId = await createUser(prisma, SUB_PREFIX);
    await addMember(prisma, eventId, memberId, AccessLevel.PARTICIPANT);
  });

  afterEach(async () => {
    await prisma.deletedProviderSub.deleteMany({ where: { formerUserId: { in: [accountId, memberId] } } });
    await cleanUp(prisma, eventIds.splice(0), SUB_PREFIX);
  });

  afterAll(() => prisma.$disconnect());

  it("knows whose account is whose by the sign-in, and has none for someone who doesn't use the app", async () => {
    await expect(findAccountIdsOf(prisma, staffId)).resolves.toEqual([accountId]);
    await expect(findAccountIdsOf(prisma, colleagueId)).resolves.toEqual([]);
    await expect(findTeamAccountIds(prisma)).resolves.toEqual([accountId]);
  });

  describe("their own case", () => {
    it.each([
      ["they filed", () => ({ reporterId: accountId })],
      ["about them", () => ({ reportedUserId: accountId })],
    ])("is a report %s, which a colleague takes", async (_what, data) => {
      const reportId = await newReport(data());

      expect(await dismiss(reportId, staffId)).toBe("CANNOT_RESOLVE_OWN_REPORT");
      expect(await dismiss(reportId, colleagueId)).toBe("succeeded");
    });

    it("is an event they organize", async () => {
      await addMember(prisma, eventId, accountId, AccessLevel.ORGANIZER);

      expect(await outcomeOf(enforcement.suspendEvent(eventId, staffId))).toBe("CANNOT_DECIDE_OWN_CASE");
      expect(await outcomeOf(enforcement.suspendEvent(eventId, colleagueId))).toBe("succeeded");
    });

    it("is an account they have an open report about", async () => {
      await newReport({ reporterId: accountId });

      expect(await outcomeOf(enforcement.suspendUser(memberId, staffId))).toBe("CANNOT_DECIDE_OWN_CASE");
    });

    it("keeps every account from them while a report about them waits", async () => {
      await newReport({ reportedUserId: accountId });

      expect(await outcomeOf(enforcement.suspendUser(memberId, staffId))).toBe("OWN_REPORT_WAITS");
      expect(await outcomeOf(enforcement.suspendUser(memberId, colleagueId))).toBe("succeeded");
    });

    it("leaves nobody free only when every moderator is part of it", async () => {
      const reportId = await newReport({ reporterId: accountId });
      expect(await isNobodyFree(prisma, reportId)).toBe(false);

      await prisma.staff.update({ where: { id: colleagueId }, data: { disabledAt: new Date() } });
      expect(await isNobodyFree(prisma, reportId)).toBe(true);
    });

    it("lists a report about them by its id alone", async () => {
      const reportId = await newReport({ reportedUserId: accountId });

      const theirs = await moderation.listReports(staffId, {});
      expect(theirs.items.map(({ id }) => id)).not.toContain(reportId);
      expect(theirs.aboutCaller.map(({ id }) => id)).toEqual([reportId]);
      expect((await moderation.listReports(colleagueId, {})).aboutCaller).toEqual([]);
    });

    it("stays shut once they have deleted their account", async () => {
      const reportId = await newReport({ reportedUserId: accountId, reason: ReportReason.VIOLENCE });
      await prisma.reportEvidence.create({ data: { reportId, subjectUserId: accountId } });
      await deletion.users.remove(accountId, "DELETE");
      expect(await find(reportId)).toMatchObject({ reportedUserId: null, status: "OPEN" });

      await expect(findAccountIdsOf(prisma, staffId)).resolves.toEqual([accountId]);
      expect(await outcomeOf(moderation.openReport(reportId, staffId))).toBe("CANNOT_HANDLE_OWN_REPORT");
      expect(await outcomeOf(moderation.openReport(reportId, colleagueId))).toBe("succeeded");
    });
  });

  it("says nothing of who blocked them on their own account's page", async () => {
    await prisma.userBlock.create({ data: { blockerId: memberId, blockedId: accountId } });

    expect(await accounts.open(staffId, accountId)).toMatchObject({ blocksReceived: null });
    expect(await accounts.open(staffId, memberId)).toMatchObject({ blocksMade: 0 });
    expect(await accounts.open(colleagueId, memberId)).toMatchObject({ blocksMade: 1 });
  });

  it("keeps the account of someone on the team from being suspended or deleted, until they are disabled", async () => {
    const suspend = () => outcomeOf(enforcement.suspendUser(accountId, colleagueId));
    expect(await suspend()).toBe("CANNOT_SUSPEND_MODERATOR");
    expect(await outcomeOf(deletion.platform.deleteUser(accountId, colleagueId, "KEEP"))).toBe(
      "CANNOT_DELETE_MODERATOR",
    );

    await prisma.staff.update({ where: { id: staffId }, data: { disabledAt: new Date() } });
    expect(await suspend()).toBe("succeeded");
  });

  it("keeps a report about them for a verdict of its own", async () => {
    const report = { id: await newReport({ reportedUserId: accountId }), escalationReasons: [] };
    await expect(isModeratorReport(prisma, report)).resolves.toBe(true);

    await prisma.staff.update({ where: { id: staffId }, data: { disabledAt: new Date() } });
    await expect(isModeratorReport(prisma, report)).resolves.toBe(false);
  });

  describe("what they decide", () => {
    it("names the staff member on the report and on the ban, and no app user", async () => {
      const reportId = await newReport();

      await reports.resolveAsPlatform(reportId, colleagueId, "REMOVE_MEMBER", "KEEP");

      expect(await find(reportId)).toMatchObject({
        closedByRole: "PLATFORM",
        resolvedById: null,
        resolvedByStaffId: colleagueId,
      });
      await expect(
        prisma.eventBan.findUniqueOrThrow({ where: { eventId_userId: { eventId, userId: memberId } } }),
      ).resolves.toMatchObject({ bannedById: null, bannedByStaffId: colleagueId });
    });

    it("keeps naming them on a ban that follows its account over a deletion", async () => {
      await reports.resolveAsPlatform(await newReport(), colleagueId, "REMOVE_MEMBER", "KEEP");
      const { providerSub } = await prisma.user.findUniqueOrThrow({ where: { id: memberId } });

      await deletion.users.remove(memberId, "KEEP");
      await expect(
        prisma.carriedBan.findMany({ where: { providerSubHash: hashProviderSub(providerSub) } }),
      ).resolves.toMatchObject([{ eventId, bannedByStaffId: colleagueId }]);

      const inAnHour = Math.floor(Date.now() / 1000) + 3600;
      const { id: userId } = await deletion.users.resolveByProviderSub(providerSub, inAnHour);
      await expect(prisma.eventBan.findMany({ where: { userId } })).resolves.toMatchObject([
        { eventId, bannedById: null, bannedByStaffId: colleagueId },
      ]);
    });

    it("is in the audit log under their name, also once they are disabled", async () => {
      await recordAdminAction(prisma, {
        action: "EVENT_SUSPENDED",
        actorId: colleagueId,
        eventId,
        details: { closedReports: 0 },
      });
      await prisma.staff.update({ where: { id: colleagueId }, data: { name: "Alex Smith", disabledAt: new Date() } });

      const { items } = await auditLog.list(staffId, { actorId: colleagueId });
      expect(items.map(({ actor }) => actor)).toEqual([{ id: colleagueId, name: "Alex Smith", username: null }]);
    });
  });
});
