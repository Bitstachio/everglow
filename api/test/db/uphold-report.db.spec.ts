/**
 * UPHOLD against a real Postgres (docs/moderation.md §3): a child-safety
 * report about a member or an event closes as right once they have been dealt
 * with, and never before. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * holding no moderators. It creates its own users and events and deletes them
 * afterwards. The logger is a stub.
 */
import { HttpException } from "@nestjs/common";
import {
  AccessLevel,
  AdminAuditAction,
  PlatformRole,
  Prisma,
  ReportActorRole,
  ReportClosedReason,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { reportingDay } from "src/common/utils/reporting-day";
import { ApiException } from "src/common/errors/api.exception";
import { SafetyMetricsService } from "src/metrics/safety-metrics.service";
import { AdminAuditLogService } from "src/moderation/platform/admin-audit-log.service";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { PlatformReportMapper } from "src/moderation/platform/platform-report.mapper";
import { PlatformUpholdService } from "src/moderation/platform/platform-uphold.service";
import { lockEventReports } from "src/moderation/report-closure";
import {
  accountAsShown,
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  eventAsShown,
  newClient,
  outcomeOf,
  quietLogger,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|uphold|";
const HOUR_MS = 60 * 60 * 1000;

describeDbSuite("uphold report")("upholding a child-safety report against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const eventIds: string[] = [];
  const reportIds: string[] = [];
  let eventId: string;
  let moderatorId: string;
  let reporterId: string;
  let memberId: string;

  const upholdOn = (client: unknown) => new PlatformUpholdService(client as never, logger as never);
  const uphold = (reportId: string, by = moderatorId) => upholdOn(prisma).uphold(reportId, by);
  const enforcement = new PlatformEnforcementService(
    prisma as never,
    { deleteObject: jest.fn() } as never,
    { preserveBeforeDelete: (keys: string[]) => Promise.resolve({ deletable: keys, retained: [] }) } as never,
    { purgeObjects: jest.fn() } as never,
    logger as never,
  );

  const newReport = async (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        reporterId,
        targetType: ReportTargetType.MEMBER,
        reportedUserId: memberId,
        reason: ReportReason.CHILD_SAFETY,
        queue: ReportQueue.PLATFORM,
        escalatedAt: new Date(),
        ...data,
      },
    });
    reportIds.push(id);
    return id;
  };
  const aboutEvent = { targetType: ReportTargetType.EVENT, reportedUserId: null };
  const find = (id: string) => prisma.report.findUniqueOrThrow({ where: { id } });
  const entries = () => prisma.adminAuditEntry.findMany({ where: { actorId: moderatorId } });

  const newModerator = async () => {
    const id = await createUser(prisma, SUB_PREFIX);
    await prisma.user.update({ where: { id }, data: { platformRole: PlatformRole.MODERATOR } });
    return id;
  };
  const suspendMember = () => prisma.user.update({ where: { id: memberId }, data: { suspendedAt: new Date() } });
  const suspendEvent = () => prisma.event.update({ where: { id: eventId }, data: { suspendedAt: new Date() } });
  const ban = () => prisma.eventBan.create({ data: { eventId, userId: memberId } });
  const leave = () => prisma.eventAccess.deleteMany({ where: { eventId, userId: memberId } });

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    // Another suite's leftover would count as a moderator who can act.
    expect(await prisma.user.count({ where: { platformRole: { not: null } } })).toBe(0);
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    eventId = await createEvent(prisma);
    eventIds.push(eventId);
    moderatorId = await newModerator();
    reporterId = await createUser(prisma, SUB_PREFIX);
    memberId = await createUser(prisma, SUB_PREFIX);
    // The event's only organizer, whom REMOVE_MEMBER refuses to remove.
    await addMember(prisma, eventId, memberId, AccessLevel.ORGANIZER);
    await addMember(prisma, eventId, reporterId, AccessLevel.PARTICIPANT);
  });

  afterEach(async () => {
    // A report whose event is gone isn't found by the event.
    await prisma.report.deleteMany({ where: { id: { in: reportIds.splice(0) } } });
    await cleanUp(prisma, eventIds.splice(0), SUB_PREFIX);
  });
  afterAll(() => prisma.$disconnect());

  describe("a report about a member", () => {
    it.each<[string, () => Promise<unknown>, ReportClosedReason]>([
      ["their account is suspended", suspendMember, "ACCOUNT_SUSPENDED"],
      ["their account is gone", () => prisma.user.delete({ where: { id: memberId } }), "ACCOUNT_DELETED"],
      ["the event is gone", () => prisma.event.delete({ where: { id: eventId } }), "EVENT_DELETED"],
      ["they were removed from the event", () => Promise.all([leave(), ban()]), "MEMBER_REMOVED"],
    ])("is upheld once %s", async (_, dealWith, closedReason) => {
      const reportId = await newReport();
      await dealWith();

      await uphold(reportId);

      expect(await find(reportId)).toMatchObject({
        status: ReportStatus.ACTIONED,
        closedReason,
        closedByRole: ReportActorRole.PLATFORM,
        resolvedById: moderatorId,
        resolvedAt: expect.any(Date) as Date,
      });
    });

    it.each<[string, () => Promise<unknown>]>([
      ["they are in the event", () => Promise.resolve()],
      ["they only left, and could join again", leave],
      ["they were let back in", ban],
      ["only the event is suspended", suspendEvent],
    ])("stays open while %s", async (_, arrange) => {
      const reportId = await newReport();
      await arrange();

      expect(await outcomeOf(uphold(reportId))).toBe("REPORTED_MEMBER_STILL_ACTIVE");
      expect(await find(reportId)).toMatchObject({ status: ReportStatus.OPEN, closedReason: null, resolvedAt: null });
      expect(await entries()).toEqual([]);
    });
  });

  describe("a report about the event", () => {
    it("is upheld once the event is suspended", async () => {
      const reportId = await newReport(aboutEvent);
      await suspendEvent();
      await uphold(reportId);
      expect(await find(reportId)).toMatchObject({ status: "ACTIONED", closedReason: "EVENT_SUSPENDED" });
    });

    it("is upheld once the event is gone", async () => {
      const reportId = await newReport(aboutEvent);
      await prisma.event.delete({ where: { id: eventId } });
      await uphold(reportId);
      expect(await find(reportId)).toMatchObject({ status: "ACTIONED", closedReason: "EVENT_DELETED" });
    });

    it("stays open while the event is running, whatever happened to its organizer", async () => {
      const reportId = await newReport(aboutEvent);
      await suspendMember();
      expect(await outcomeOf(uphold(reportId))).toBe("REPORTED_EVENT_STILL_ACTIVE");
      expect(await find(reportId)).toMatchObject({ status: ReportStatus.OPEN });
    });

    it("stays as decided when the event is restored later", async () => {
      const reportId = await newReport(aboutEvent);
      await suspendEvent();
      await uphold(reportId);
      const decided = await find(reportId);

      await enforcement.restoreEvent(eventId, moderatorId, await eventAsShown(prisma, eventId, "RESTORE"));

      expect(await find(reportId)).toEqual({ ...decided, updatedAt: expect.any(Date) as Date });
    });
  });

  it("stays as decided when the account's suspension is lifted later", async () => {
    const reportId = await newReport();
    await suspendMember();
    await uphold(reportId);
    const decided = await find(reportId);

    await enforcement.unsuspendUser(memberId, moderatorId, await accountAsShown(prisma, memberId));

    expect(await find(reportId)).toEqual(decided);
  });

  it("is for no other report", async () => {
    const photoId = await createPhoto(prisma, eventId, memberId);
    const onPhoto = await newReport({ targetType: ReportTargetType.PHOTO, photoId });
    const other = await newReport({ reason: ReportReason.HARASSMENT });
    await suspendMember();

    for (const reportId of [onPhoto, other]) {
      await expect(uphold(reportId)).rejects.toMatchObject({ status: 400 });
      expect(await find(reportId)).toMatchObject({ status: ReportStatus.OPEN });
    }
  });

  it("closes this report alone, and keeps its hold", async () => {
    const holdUntil = new Date(Date.now() + 24 * HOUR_MS);
    const reportId = await newReport({ holdUntil, holdReason: "CHILD_SAFETY" });
    const second = await newReport({ reporterId: await createUser(prisma, SUB_PREFIX) });
    await suspendMember();

    await uphold(reportId);

    expect(await find(reportId)).toMatchObject({ status: "ACTIONED", holdUntil, holdReason: "CHILD_SAFETY" });
    expect(await find(second)).toMatchObject({ status: ReportStatus.OPEN });
  });

  it.each([
    ["no report to the authorities", null, false],
    ["a report to the authorities", new Date("2026-12-01T00:00:00.000Z"), true],
  ])("goes through with %s, and the record says so", async (_, authorityReportedAt, authorityReported) => {
    const reportId = await newReport({ authorityReportedAt });
    await suspendMember();

    await uphold(reportId);

    expect(await find(reportId)).toMatchObject({ authorityReportedAt });
    expect(await entries()).toMatchObject([
      {
        action: "REPORT_UPHELD",
        reportId,
        eventId,
        targetUserId: null,
        ownCase: false,
        details: { closedReason: "ACCOUNT_SUSPENDED", authorityReported },
      },
    ]);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: "report.resolved", action: "UPHOLD", authorityReported, audit: true }),
      expect.any(String),
    );
  });

  describe("a second verdict", () => {
    it("is refused once the report is closed", async () => {
      const reportId = await newReport();
      await suspendMember();
      await uphold(reportId);
      expect(await outcomeOf(uphold(reportId))).toBe("REPORT_ALREADY_RESOLVED");
      expect(await entries()).toHaveLength(1);
    });

    it("is refused when another one was saved after the report was read", async () => {
      const reportId = await newReport();
      await suspendMember();
      const late = changedAfter(prisma, "Report", "findUnique", () =>
        prisma.report.update({
          where: { id: reportId },
          data: { status: ReportStatus.DISMISSED, resolvedAt: new Date() },
        }),
      );
      expect(await outcomeOf(upholdOn(late).uphold(reportId, moderatorId))).toBe("REPORT_ALREADY_RESOLVED");
      expect(await find(reportId)).toMatchObject({ status: ReportStatus.DISMISSED, closedReason: null });
      expect(await entries()).toEqual([]);
    });

    it("is refused to one of two moderators at once", async () => {
      const reportId = await newReport();
      const second = await newModerator();
      await suspendMember();
      const outcomes = await Promise.all([outcomeOf(uphold(reportId)), outcomeOf(uphold(reportId, second))]);
      expect(outcomes.filter((outcome) => outcome === "REPORT_ALREADY_RESOLVED")).toHaveLength(1);
    });
  });

  it("waits for a restore that is being saved, and then finds the event running", async () => {
    const reportId = await newReport(aboutEvent);
    await suspendEvent();
    let upholding: Promise<unknown> | undefined;

    await prisma.$transaction(async (tx) => {
      // What a restore does first: the reports' lock, then the event.
      await lockEventReports(tx, eventId);
      await tx.event.update({ where: { id: eventId }, data: { suspendedAt: null } });
      upholding = outcomeOf(uphold(reportId));
      // Until it is done, or waits for this transaction.
      const isWaiting = async () =>
        (
          await prisma.$queryRaw<unknown[]>`
            SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
        ).length > 0;
      let isDone = false;
      void upholding.then(() => (isDone = true));
      while (!isDone && !(await isWaiting())) await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(await upholding).toBe("REPORTED_EVENT_STILL_ACTIVE");
    expect(await find(reportId)).toMatchObject({ status: ReportStatus.OPEN });
  });

  describe("the moderator's own case", () => {
    it("waits for another moderator, who can decide it", async () => {
      const reportId = await newReport({ reporterId: moderatorId });
      const second = await newModerator();
      await suspendMember();
      expect(await outcomeOf(uphold(reportId))).toBe("CANNOT_RESOLVE_OWN_REPORT");
      await uphold(reportId, second);
      expect(await find(reportId)).toMatchObject({ status: "ACTIONED", resolvedById: second });
    });

    it("is one about an event they organize", async () => {
      await addMember(prisma, eventId, moderatorId, AccessLevel.ORGANIZER);
      const reportId = await newReport(aboutEvent);
      await newModerator();
      await suspendEvent();
      expect(await outcomeOf(uphold(reportId))).toBe("CANNOT_RESOLVE_OWN_REPORT");
    });

    it("is one about an event in which another report about them is open", async () => {
      const second = await newModerator();
      const reportId = await newReport(aboutEvent);
      await newReport({ reportedUserId: moderatorId });
      await suspendEvent();
      expect(await outcomeOf(uphold(reportId))).toBe("CANNOT_RESOLVE_OWN_REPORT");
      await uphold(reportId, second);
      expect(await find(reportId)).toMatchObject({ status: "ACTIONED", resolvedById: second });
    });

    it("can be decided on an event in which every moderator was reported", async () => {
      const second = await newModerator();
      const closed = { status: ReportStatus.DISMISSED, resolvedAt: new Date() };
      await newReport({ reportedUserId: moderatorId, ...closed });
      await newReport({ reportedUserId: second, ...closed });
      const reportId = await newReport(aboutEvent);
      await suspendEvent();
      await uphold(reportId);
      expect(await entries()).toMatchObject([{ action: "REPORT_UPHELD", ownCase: true }]);
    });

    it("is theirs when nobody else is left, and is recorded as their own", async () => {
      const reportId = await newReport({ reporterId: moderatorId });
      await suspendMember();
      await uphold(reportId);
      expect(await entries()).toMatchObject([{ action: "REPORT_UPHELD", ownCase: true }]);
    });
  });

  // UPHOLD is for child safety only, so one different answer to a moderator
  // who is reported tells them that theirs is about that (docs/moderation.md §8).
  describe("a report about the moderator who asks", () => {
    const aboutThem: Record<ReportTargetType, () => Promise<string>> = {
      MEMBER: () => newReport({ reportedUserId: moderatorId }),
      EVENT: async () => {
        await addMember(prisma, eventId, moderatorId, AccessLevel.ORGANIZER);
        return newReport(aboutEvent);
      },
      PHOTO: async () => {
        const photoId = await createPhoto(prisma, eventId, moderatorId);
        const evidence = { create: { objectS3Key: `photos/${photoId}`, subjectUserId: moderatorId } };
        return newReport({ targetType: ReportTargetType.PHOTO, photoId, reportedUserId: moderatorId, evidence });
      },
    };
    const lists = new PlatformModerationService(prisma as never, {} as never, {} as never, logger as never);
    const auditLog = new AdminAuditLogService(prisma as never, logger as never);

    /** Every UPHOLD there is, of a report in every state, about something in every state: the whole answers. */
    const answersTo = async (reportId: string) => {
      const answers: unknown[] = [];
      for (const suspendedAt of [null, new Date()]) {
        await prisma.event.update({ where: { id: eventId }, data: { suspendedAt } });
        for (const status of Object.values(ReportStatus)) {
          for (const authorityReportedAt of [null, new Date()]) {
            const resolvedAt = status === ReportStatus.OPEN ? null : new Date();
            const authorityReference = authorityReportedAt && "CT-1";
            await prisma.report.update({
              where: { id: reportId },
              data: { status, resolvedAt, authorityReportedAt, authorityReference },
            });
            for (const photos of [undefined, "KEEP", "DELETE"] as const) {
              const error: unknown = await upholdOn(prisma)
                .uphold(reportId, moderatorId, photos)
                .catch((error: unknown) => error);
              answers.push(error instanceof HttpException ? [error.getStatus(), error.getResponse()] : error);
            }
          }
        }
      }
      return answers;
    };

    it.each(Object.values(ReportTargetType))("answers the same whatever it is for (%s)", async (targetType) => {
      const reportId = await aboutThem[targetType]();
      await newModerator();

      const refusal = new ApiException("CANNOT_RESOLVE_OWN_REPORT", { reportId });
      // The same report every time, so nothing but the reason can make a difference.
      for (const reason of Object.values(ReportReason)) {
        await prisma.report.update({ where: { id: reportId }, data: { reason } });
        const answers = await answersTo(reportId);
        expect(answers).toEqual(answers.map(() => [403, refusal.getResponse()]));
      }
      expect(await entries()).toEqual([]);
    });

    it("is answered by what it says when nobody else is left, since they may open it then", async () => {
      const reportId = await aboutThem.MEMBER();
      expect(await outcomeOf(uphold(reportId))).toBe("REPORTED_MEMBER_STILL_ACTIVE");
      // One about a moderator can be upheld whatever it is for, so this answers the same.
      await prisma.report.update({ where: { id: reportId }, data: { reason: ReportReason.HARASSMENT } });
      expect(await outcomeOf(uphold(reportId))).toBe("REPORTED_MEMBER_STILL_ACTIVE");
    });

    it("doesn't show them that it was upheld", async () => {
      const reportId = await aboutThem.EVENT();
      const second = await newModerator();
      await suspendEvent();
      await uphold(reportId, second);

      const listed = async () => {
        const page = await lists.listReports(moderatorId, { status: [ReportStatus.ACTIONED], eventId });
        return PlatformReportMapper.toListResponseDto(page);
      };
      const upheld = await listed();
      expect(upheld.items).toEqual([]);
      expect(upheld.aboutCaller).toEqual([
        {
          id: reportId,
          status: "ACTIONED",
          createdAt: expect.any(Date) as Date,
          removalDueAt: null,
          waitsForAnotherModerator: true,
        },
      ]);
      // An ordinary report that was decided looks the same.
      await prisma.report.update({
        where: { id: reportId },
        data: { reason: ReportReason.SPAM, closedReason: ReportClosedReason.EVENT_SUSPENDED },
      });
      expect(await listed()).toEqual(upheld);

      const logged = async (by: string, action?: AdminAuditAction[]) =>
        (await auditLog.list(by, { action, actorId: second })).items.map((entry) => entry.report?.id);
      expect(await logged(second, [AdminAuditAction.REPORT_UPHELD])).toEqual([reportId]);
      expect(await logged(moderatorId, [AdminAuditAction.REPORT_UPHELD])).toEqual([]);
      expect(await logged(moderatorId)).toEqual([]);
    });
  });

  it("counts as a moderator's decision, measured against the 24-hour goal", async () => {
    const metrics = new SafetyMetricsService(prisma as never, { getOrThrow: () => 365 } as never);
    const today = reportingDay(new Date());
    // Asked the day after: only days that are over have numbers.
    const tomorrow = new Date(Date.now() + 24 * HOUR_MS);
    const decisions = async () => (await metrics.safety(moderatorId, { from: today, to: today }, tomorrow)).platform;
    const inTime = await newReport({ escalatedAt: new Date(Date.now() - HOUR_MS) });
    const late = await newReport({
      escalatedAt: new Date(Date.now() - 30 * HOUR_MS),
      reporterId: await createUser(prisma, SUB_PREFIX),
    });
    await suspendMember();
    const before = await decisions();

    await uphold(inTime);
    await uphold(late);

    const after = await decisions();
    expect(after.decided - before.decided).toBe(2);
    expect(after.withinGoal - before.withinGoal).toBe(1);
  });
});
