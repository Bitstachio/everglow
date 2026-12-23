/**
 * A report about an event stays a moderator's own case after they stop
 * organizing it, against a real Postgres: the rows that say so are written by
 * triggers (docs/moderation.md §8). Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * holding no moderators. It creates its own users and events and deletes them
 * afterwards. S3, push notifications and the logger are stubs.
 */
import {
  AccessLevel,
  PlatformRole,
  Prisma,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EventsService } from "src/events/events.service";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { PlatformReportMapper } from "src/moderation/platform/platform-report.mapper";
import { ReportsService } from "src/moderation/reports.service";
import {
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createUser,
  describeDbSuite,
  eventAsShown,
  newClient,
  outcomeOf,
  quietLogger,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|formerorganizers|";
const HOUR_MS = 60 * 60 * 1000;

describeDbSuite("moderator former organizers")("a moderator who stopped organizing a reported event", () => {
  const a = newClient();
  const b = newClient();
  const logger = quietLogger();
  const eventIds: string[] = [];
  let eventId: string;
  let moderatorId: string;
  let anotherModeratorId: string;
  let coOrganizerId: string;
  let reporterId: string;

  const s3 = { deleteObjects: (keys: string[]) => Promise.resolve({ deleted: keys, failed: [] }) };
  const config = { getOrThrow: () => 365 };
  const evidence = new EvidenceService(
    a as never,
    s3 as never,
    config as never,
    logger as never,
    {
      removeCopies: () => Promise.resolve([]),
      findReportsWithCopiesLeft: () => Promise.resolve([]),
    } as never,
  );
  const purge = { purgeObjects: jest.fn(() => Promise.resolve()) };
  const eventsOn = (prisma: unknown) =>
    new EventsService(
      prisma as never,
      new AbilityFactory(a as never),
      purge as never,
      { getDownloadUrl: () => Promise.resolve(null) } as never,
      {} as never,
      { countVisibleByUploader: () => Promise.resolve(new Map()) } as never,
      { kick: jest.fn() } as never,
      quietLogger() as never,
    );
  const reportsOn = (prisma: unknown) =>
    new ReportsService(
      prisma as never,
      new AbilityFactory(a as never),
      new PhotoVisibilityService(a as never),
      s3 as never,
      purge as never,
      evidence,
      {
        notify: () => Promise.resolve(0),
        notifyReportToCheck: () => Promise.resolve(0),
        kick: () => undefined,
      } as never,
      config as never,
      logger as never,
    );
  const enforcement = new PlatformEnforcementService(
    a as never,
    s3 as never,
    evidence,
    purge as never,
    logger as never,
  );
  const moderation = new PlatformModerationService(a as never, s3 as never, evidence, logger as never);

  const promote = (id: string) => a.user.update({ where: { id }, data: { platformRole: PlatformRole.MODERATOR } });
  const newReport = async (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
    const { id } = await a.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        reporterId,
        targetType: ReportTargetType.EVENT,
        reason: ReportReason.OTHER,
        queue: "PLATFORM",
        ...data,
      },
    });
    return id;
  };
  const close = (status: ReportStatus = ReportStatus.DISMISSED) =>
    a.report.updateMany({ where: { eventId }, data: { status, resolvedAt: new Date() } });
  const kept = () => a.reportFormerOrganizer.findMany({ where: { user: { providerSub: { startsWith: SUB_PREFIX } } } });
  const open = (reportId: string, callerId = moderatorId) => outcomeOf(moderation.openReport(reportId, callerId));
  const loggedOwnCase = () => {
    const calls = logger.info.mock.calls as [{ ownCase?: boolean }][];
    return calls
      .map(([line]) => line.ownCase)
      .filter((ownCase) => ownCase !== undefined)
      .at(-1);
  };

  beforeAll(async () => {
    await cleanUp(a, [], SUB_PREFIX);
    // Another suite's leftover would count as a moderator who can act.
    expect(await a.user.count({ where: { platformRole: { not: null } } })).toBe(0);
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    eventId = await createEvent(a, {
      galleryOpensAt: new Date(Date.now() - 2 * HOUR_MS),
      galleryClosesAt: new Date(Date.now() - HOUR_MS),
    });
    eventIds.push(eventId);
    [moderatorId, anotherModeratorId, coOrganizerId, reporterId] = [
      await createUser(a, SUB_PREFIX),
      await createUser(a, SUB_PREFIX),
      await createUser(a, SUB_PREFIX),
      await createUser(a, SUB_PREFIX),
    ];
    await promote(moderatorId);
    await promote(anotherModeratorId);
    await a.user.updateMany({
      where: { providerSub: { startsWith: SUB_PREFIX } },
      data: { termsAcceptedAt: new Date() },
    });
    await addMember(a, eventId, moderatorId, AccessLevel.ORGANIZER);
    await addMember(a, eventId, coOrganizerId, AccessLevel.ORGANIZER);
    await addMember(a, eventId, reporterId, AccessLevel.PARTICIPANT);
  });

  afterEach(async () => {
    // Reports outlive their event, and their reporter's account.
    await a.report.deleteMany({ where: { reporter: { providerSub: { startsWith: SUB_PREFIX } } } });
    await cleanUp(a, eventIds.splice(0), SUB_PREFIX);
  });

  afterAll(() => Promise.all([a.$disconnect(), b.$disconnect()]));

  const leave = () => eventsOn(a).leaveEvent(eventId, moderatorId);
  const demote = () => eventsOn(a).updateUserAccessLevel(eventId, coOrganizerId, moderatorId, AccessLevel.VIEWER);

  /** Every way someone stops organizing an event that stays. */
  const departures: [string, () => Promise<unknown>][] = [
    ["leaves", leave],
    ["is made a viewer", demote],
    ["is removed by another organizer", () => eventsOn(a).removeUserFromEvent(eventId, coOrganizerId, moderatorId)],
    [
      "is removed by the platform",
      async () => {
        const reportId = await newReport({ targetType: ReportTargetType.MEMBER, reportedUserId: moderatorId });
        await reportsOn(a).resolveAsPlatform(reportId, anotherModeratorId, "REMOVE_MEMBER");
      },
    ],
  ];
  /** Every way the event itself goes, once its reports are closed. */
  const deletions: [string, () => Promise<unknown>][] = [
    ["is deleted by an organizer", () => eventsOn(a).delete(eventId, moderatorId)],
    ["is deleted by the platform", () => enforcement.deleteEvent(eventId, anotherModeratorId)],
  ];

  it.each(departures)("who %s can neither open nor decide the report, or decide on the event", async (_how, depart) => {
    const reportId = await newReport();
    await depart();

    expect(await open(reportId)).toBe("CANNOT_HANDLE_OWN_REPORT");
    expect(await outcomeOf(reportsOn(a).resolveAsPlatform(reportId, moderatorId, "DISMISS"))).toBe(
      "CANNOT_RESOLVE_OWN_REPORT",
    );
    expect(await outcomeOf(enforcement.suspendEvent(eventId, moderatorId))).toBe("CANNOT_DECIDE_OWN_CASE");

    expect(await open(reportId, anotherModeratorId)).toBe("succeeded");
    expect(await outcomeOf(reportsOn(a).resolveAsPlatform(reportId, anotherModeratorId, "DISMISS"))).toBe("succeeded");
    expect(loggedOwnCase()).toBe(false);
  });

  it.each(departures)(
    "who %s after the report was upheld can't open it, or restore the event",
    async (_how, depart) => {
      const reportId = await newReport();
      await close(ReportStatus.ACTIONED);
      await depart();

      expect(await open(reportId)).toBe("CANNOT_HANDLE_OWN_REPORT");
      expect(
        await outcomeOf(enforcement.restoreEvent(eventId, moderatorId, await eventAsShown(a, eventId, "RESTORE"))),
      ).toBe("CANNOT_DECIDE_OWN_CASE");
    },
  );

  // The platform removes a member by upholding a report about them, and that one still counts.
  it.each(departures)(
    "who %s after the report was dismissed can't open it, but restore the event",
    async (how, depart) => {
      const reportId = await newReport();
      await close();
      await depart();

      expect(await open(reportId)).toBe("CANNOT_HANDLE_OWN_REPORT");
      expect(
        await outcomeOf(enforcement.restoreEvent(eventId, moderatorId, await eventAsShown(a, eventId, "RESTORE"))),
      ).toBe(how === "is removed by the platform" ? "CANNOT_DECIDE_OWN_CASE" : "succeeded");
    },
  );

  it.each(deletions)("can't open the report when the event %s", async (_how, remove) => {
    const reportId = await newReport();
    await close();
    await remove();

    expect((await a.report.findUniqueOrThrow({ where: { id: reportId } })).eventId).toBeNull();
    expect(await open(reportId)).toBe("CANNOT_HANDLE_OWN_REPORT");
    expect(await open(reportId, anotherModeratorId)).toBe("succeeded");
  });

  it("counts an organizer who was added after the report was filed", async () => {
    await a.eventAccess.deleteMany({ where: { eventId, userId: moderatorId } });
    const reportId = await newReport();
    await addMember(a, eventId, moderatorId, AccessLevel.ORGANIZER);
    await leave();

    expect(await open(reportId)).toBe("CANNOT_HANDLE_OWN_REPORT");
  });

  it("counts an organizer who becomes a moderator after they left", async () => {
    await a.user.update({ where: { id: moderatorId }, data: { platformRole: null } });
    const reportId = await newReport();
    await leave();
    await promote(moderatorId);

    expect(await open(reportId)).toBe("CANNOT_HANDLE_OWN_REPORT");
  });

  it("doesn't count one who had left before the report was filed, or was never an organizer", async () => {
    await leave();
    await promote(reporterId);
    const reportId = await newReport({ reporterId: coOrganizerId });
    await eventsOn(a).leaveEvent(eventId, reporterId);

    expect(await open(reportId)).toBe("succeeded");
    expect(await open(reportId, reporterId)).toBe("succeeded");
    expect(await kept()).toEqual([]);
  });

  it("doesn't count reports about a photo or a member of the event", async () => {
    const reportId = await newReport({ targetType: ReportTargetType.MEMBER, reportedUserId: coOrganizerId });
    await leave();

    expect(await open(reportId)).toBe("succeeded");
    expect(await kept()).toEqual([]);
  });

  it("may handle it when nobody else can, logged as their own case", async () => {
    await a.user.update({ where: { id: anotherModeratorId }, data: { platformRole: null } });
    const reportId = await newReport();
    await leave();

    expect(await open(reportId)).toBe("succeeded");
    expect(loggedOwnCase()).toBe(true);
    expect(await outcomeOf(reportsOn(a).resolveAsPlatform(reportId, moderatorId, "DISMISS"))).toBe("succeeded");
    expect(loggedOwnCase()).toBe(true);
  });

  it("is in nobody's answer: only the moderator sees that the report is theirs", async () => {
    const reportId = await newReport();
    await leave();
    const answers = async (callerId: string) =>
      PlatformReportMapper.toListResponseDto(await moderation.listReports(callerId, { eventId }));

    const own = await answers(moderatorId);
    expect(own.items).toEqual([]);
    expect(own.aboutCaller.map((report) => report.id)).toEqual([reportId]);

    const others = await answers(anotherModeratorId);
    const opened = PlatformReportMapper.toResponseDto(await moderation.openReport(reportId, anotherModeratorId), {
      lossIfDismissed: null,
      newestTargetReportAt: null,
      eventHasAnotherCover: false,
    });
    expect(others.items.map((report) => report.id)).toEqual([reportId]);
    expect(JSON.stringify([others, opened])).not.toContain(moderatorId);
  });

  describe("what is kept", () => {
    it("goes with the account", async () => {
      await newReport();
      await leave();
      await eventsOn(a).updateUserAccessLevel(eventId, coOrganizerId, reporterId, AccessLevel.ORGANIZER);
      await eventsOn(a).leaveEvent(eventId, coOrganizerId);
      expect((await kept()).map((row) => row.userId).sort()).toEqual([moderatorId, coOrganizerId].sort());

      await a.user.delete({ where: { id: moderatorId } });

      expect((await kept()).map((row) => row.userId)).toEqual([coOrganizerId]);
    });

    it("never starts for an account that is being deleted", async () => {
      await newReport();
      await a.user.update({ where: { id: moderatorId }, data: { deletionStartedAt: new Date() } });

      await a.user.delete({ where: { id: moderatorId } });

      expect(await a.eventAccess.count({ where: { userId: moderatorId } })).toBe(0);
      expect(await kept()).toEqual([]);
    });

    it("goes with the report", async () => {
      const reportId = await newReport();
      await newReport({ reporterId: coOrganizerId });
      await leave();
      expect(await kept()).toHaveLength(2);

      await a.report.delete({ where: { id: reportId } });

      expect(await kept()).toHaveLength(1);
    });
  });

  describe("at the same moment", () => {
    /** Starts `change` and gives it up to 200 ms: it may have to wait for a lock the request under test holds. */
    const meanwhile = (change: () => Promise<unknown>, started: Promise<unknown>[]) => async () => {
      const running = outcomeOf(change());
      started.push(running);
      return Promise.race([running, new Promise((resolve) => setTimeout(resolve, 200))]);
    };
    const file = (prisma: unknown) =>
      reportsOn(prisma).reportEvent(eventId, reporterId, { reason: ReportReason.OTHER });

    it("a report that is being filed keeps an organizer who leaves", async () => {
      const started: Promise<unknown>[] = [];
      const leaving = meanwhile(() => eventsOn(b).leaveEvent(eventId, moderatorId), started);

      await file(changedAfter(a, "Report", "createManyAndReturn", leaving));

      expect(await Promise.all(started)).toEqual(["succeeded"]);
      const { id } = await a.report.findFirstOrThrow({ where: { eventId } });
      expect(await open(id)).toBe("CANNOT_HANDLE_OWN_REPORT");
    });

    it("a report waits for an organizer who is leaving", async () => {
      const started: Promise<unknown>[] = [];
      const reportsDuringLeave: number[] = [];
      const filing = async () => {
        await meanwhile(() => file(b), started)();
        reportsDuringLeave.push(await b.report.count({ where: { eventId } }));
      };

      await eventsOn(changedAfter(a, "EventAccess", "delete", filing)).leaveEvent(eventId, moderatorId);

      expect(reportsDuringLeave).toEqual([0]);
      expect(await Promise.all(started)).toEqual(["succeeded"]);
      expect(await a.report.count({ where: { eventId } })).toBe(1);
    });

    it("a report that is being filed keeps the organizers of an event that is deleted", async () => {
      const started: Promise<unknown>[] = [];
      const deleting = meanwhile(() => b.event.delete({ where: { id: eventId } }), started);

      await file(changedAfter(a, "Report", "createManyAndReturn", deleting));

      expect(await Promise.all(started)).toEqual(["succeeded"]);
      const { id } = await a.report.findFirstOrThrow({ where: { reporterId } });
      expect(await open(id)).toBe("CANNOT_HANDLE_OWN_REPORT");
    });

    it("an account's last step and a change of its role don't wait for each other", async () => {
      await newReport();
      await a.user.update({ where: { id: moderatorId }, data: { deletionStartedAt: new Date() } });

      await b.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${moderatorId}::uuid FOR UPDATE`;
        // The write alone: a request that read the member before their deletion started.
        const demoting = a.eventAccess.updateMany({
          where: { eventId, userId: moderatorId },
          data: { accessLevel: AccessLevel.VIEWER },
        });
        expect(await outcomeOf(demoting)).toBe("succeeded");
        await tx.user.delete({ where: { id: moderatorId } });
      });

      expect(await a.user.count({ where: { id: moderatorId } })).toBe(0);
    });

    it("a report that is being purged doesn't stop an organizer from leaving", async () => {
      const reportId = await newReport();
      let leaving: Promise<unknown> | undefined;

      await b.$transaction(async (tx) => {
        await tx.report.delete({ where: { id: reportId } });
        leaving = outcomeOf(leave());
        await new Promise((resolve) => setTimeout(resolve, 200));
      });

      expect(await leaving).toBe("succeeded");
      expect(await kept()).toEqual([]);
    });
  });
});
