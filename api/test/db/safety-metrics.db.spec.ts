/**
 * What became of reports, against a real Postgres. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * The suite empties DailyTotals. It lives in 2018, where no other suite has
 * reports; the open ones are counted in the whole database, so those numbers
 * are compared with the ones before.
 */
import {
  AccessLevel,
  Prisma,
  ReportActorRole,
  ReportClosedReason,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { SafetyMetricsService } from "src/metrics/safety-metrics.service";
import {
  addMember,
  cleanUp,
  createEvent,
  createModerator,
  createUser,
  describeDbSuite,
  newClient,
  setRole,
} from "./helpers";

const SUB_PREFIX = "auth0|safety-metrics-db-test-";

/** 10 July 2018 in Toronto, four hours behind UTC. */
const DAY = "2018-07-10";
const DAY_START = new Date("2018-07-10T04:00:00.000Z");
const DAY_END = new Date("2018-07-11T04:00:00.000Z");
const NOON = new Date("2018-07-10T16:00:00.000Z");
const NOW = new Date("2018-08-01T16:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;
const justBefore = (date: Date) => new Date(date.getTime() - 1);
const hoursBefore = (hours: number, date = NOON) => new Date(date.getTime() - hours * HOUR_MS);

const NONE = { open: 0, removed: 0, dismissed: 0, targetGone: 0 };

describeDbSuite("safety metrics")("the numbers about reports against Postgres", () => {
  const db = newClient();
  const reportIds: string[] = [];
  const eventIds: string[] = [];
  const service = (retentionDays = 365) =>
    new SafetyMetricsService(db as never, { getOrThrow: () => retentionDays } as never);
  let moderatorId: string;
  const safetyOf = (from: string, to = from, callerId = moderatorId) => service().safety(callerId, { from, to }, NOW);

  const newReport = async (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
    const { id } = await db.report.create({
      data: {
        eventTitle: "Db test",
        targetType: ReportTargetType.EVENT,
        reason: ReportReason.SPAM,
        createdAt: NOON,
        // The database wants a reason next to who closed it.
        closedReason: data.closedByRole ? ReportClosedReason.DISMISSED : null,
        ...data,
      },
    });
    reportIds.push(id);
    return id;
  };

  /** One a moderator decided at noon, `hours` after it reached them. */
  const newDecided = (hours: number, data: Partial<Prisma.ReportUncheckedCreateInput> = {}) =>
    newReport({
      status: ReportStatus.DISMISSED,
      queue: ReportQueue.PLATFORM,
      closedByRole: ReportActorRole.PLATFORM,
      escalatedAt: hoursBefore(hours),
      resolvedAt: NOON,
      createdAt: hoursBefore(hours + 24),
      ...data,
    });

  const countedOn = (day: string, data: { reportsFiled: number; reportsClosed: number; photosAdded: number }) =>
    db.dailyTotals.create({
      data: {
        day: new Date(`${day}T00:00:00.000Z`),
        newAccounts: 0,
        newEvents: 0,
        joins: 0,
        galleriesOpened: 0,
        galleriesClosed: 0,
        ...data,
      },
    });

  beforeEach(async () => {
    await db.dailyTotals.deleteMany();
    moderatorId = await createUser(db, SUB_PREFIX);
    await setRole(db, moderatorId, "MODERATOR");
  });

  afterEach(async () => {
    await db.report.deleteMany({ where: { id: { in: reportIds.splice(0) } } });
    await db.dailyTotals.deleteMany();
    await cleanUp(db, eventIds.splice(0), SUB_PREFIX);
  });

  afterAll(() => db.$disconnect());

  it("says what became of the reports filed on each day, and for each reason", async () => {
    const closed = { resolvedAt: NOW, closedByRole: ReportActorRole.ORGANIZER };
    await newReport({ createdAt: DAY_START });
    await newReport({ status: ReportStatus.ACTIONED, ...closed });
    await newReport({ status: ReportStatus.DISMISSED, ...closed, createdAt: justBefore(DAY_END) });
    await newReport({ status: ReportStatus.TARGET_GONE, ...closed, reason: ReportReason.HARASSMENT });
    await newReport({ createdAt: DAY_END });
    await newReport({ createdAt: justBefore(DAY_START) });

    const { byReason, days } = await safetyOf(DAY, "2018-07-12");

    expect(byReason.map(({ reason }) => reason)).toEqual(Object.values(ReportReason));
    expect(byReason.filter(({ filed }) => filed > 0)).toEqual([
      { reason: "SPAM", filed: 4, open: 2, removed: 1, dismissed: 1, targetGone: 0 },
      { reason: ReportReason.HARASSMENT, filed: 1, open: 0, removed: 0, dismissed: 0, targetGone: 1 },
    ]);
    expect(days.map(({ outcomes }) => outcomes)).toEqual([
      { open: 1, removed: 1, dismissed: 1, targetGone: 1 },
      { ...NONE, open: 1 },
      NONE,
    ]);
  });

  it("puts them next to what was counted that night, and null when it wasn't", async () => {
    await countedOn(DAY, { reportsFiled: 3, reportsClosed: 2, photosAdded: 1000 });

    const { totals, days } = await safetyOf("2018-07-09", DAY);

    expect(totals).toEqual({
      filed: { value: 3, previous: null },
      closed: { value: 2, previous: null },
      photosAdded: { value: 1000, previous: null },
    });
    expect(days).toEqual([
      { day: "2018-07-09", status: "BEFORE_COLLECTION", filed: null, photosAdded: null, outcomes: NONE },
      { day: DAY, status: "COUNTED_LATE", filed: 3, photosAdded: 1000, outcomes: NONE },
    ]);
  });

  it("measures a moderator's decision from when the report reached them", async () => {
    for (const hours of [0.01, 1, 3, 12, 24, 24.5]) await newDecided(hours);
    // An identical copy of a removed image, closed as it was found.
    await newDecided(0, { status: ReportStatus.ACTIONED });
    // Not theirs, no verdict, or still open.
    await newDecided(2, { closedByRole: ReportActorRole.ORGANIZER });
    await newDecided(2, { status: ReportStatus.TARGET_GONE });
    await newReport({ queue: ReportQueue.PLATFORM, escalatedAt: hoursBefore(2) });
    await newDecided(5, { resolvedAt: hoursBefore(24), escalatedAt: hoursBefore(29) });

    const { platform } = await safetyOf(DAY);

    expect(platform).toEqual({
      goalHours: 24,
      decided: 6,
      withinGoal: 5,
      medianMinutes: 180,
      byHours: [
        { fromHours: 0, toHours: 1, reports: 2 },
        { fromHours: 1, toHours: 4, reports: 1 },
        { fromHours: 4, toHours: 12, reports: 1 },
        { fromHours: 12, toHours: 24, reports: 1 },
        { fromHours: 24, toHours: null, reports: 1 },
      ],
      previous: { decided: 1, withinGoal: 1, medianMinutes: 300 },
    });
  });

  it("has no median when nothing was decided", async () => {
    expect((await safetyOf(DAY)).platform).toMatchObject({ decided: 0, withinGoal: 0, medianMinutes: null });
  });

  describe("the legal deadline of an intimate image", () => {
    const reason = ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE;
    const hoursFromNow = (hours: number) => hoursBefore(-hours, NOW);

    it("counts one that closed on the deadline as in time, and one a moment later as late", async () => {
      await newDecided(1, { reason, removalDueAt: NOON });
      await newDecided(1, { reason, removalDueAt: justBefore(NOON) });
      // No deadline, or closed on another day.
      await newDecided(1);
      await newDecided(1, { reason, removalDueAt: NOON, resolvedAt: DAY_END });

      expect((await safetyOf(DAY)).intimateImages).toMatchObject({ limitHours: 48, closed: 2, inTime: 1 });
    });

    it("counts one whose target was gone by the time it closed as late too", async () => {
      await newDecided(1, {
        reason,
        removalDueAt: hoursBefore(363 * 24),
        status: ReportStatus.TARGET_GONE,
        closedReason: ReportClosedReason.PHOTO_DELETED,
        closedByRole: ReportActorRole.SYSTEM,
      });

      expect((await safetyOf(DAY)).intimateImages).toMatchObject({ closed: 1, inTime: 0 });
    });

    it("shows an open one, and that it is overdue from the deadline on, whatever the range", async () => {
      const { open, overdue } = (await safetyOf(DAY)).intimateImages;
      const openNow = async () => (await safetyOf(DAY)).intimateImages;

      await newReport({ reason, removalDueAt: hoursFromNow(1), createdAt: DAY_END });
      expect(await openNow()).toMatchObject({ closed: 0, inTime: 0, open: open + 1, overdue });

      await newReport({ reason, removalDueAt: NOW, createdAt: DAY_END });
      await newReport({ reason, removalDueAt: hoursFromNow(-100), createdAt: DAY_END });
      expect(await openNow()).toMatchObject({ closed: 0, inTime: 0, open: open + 3, overdue: overdue + 2 });
    });
  });

  describe("reports about the moderator who asks", () => {
    const actioned = {
      status: ReportStatus.ACTIONED,
      closedByRole: ReportActorRole.PLATFORM,
      closedReason: ReportClosedReason.MEMBER_REMOVED,
      resolvedAt: NOW,
    };
    const filedByReason = async (callerId?: string) =>
      Object.fromEntries(
        (await safetyOf(DAY, DAY, callerId)).byReason
          .filter(({ filed }) => filed > 0)
          .map(({ reason, filed }) => [reason, filed]),
      );

    it("keeps their reasons out, says how many there are, and shows them to everyone else", async () => {
      const { id: otherId } = await createModerator(db, SUB_PREFIX);
      const eventId = await createEvent(db);
      eventIds.push(eventId);
      await addMember(db, eventId, moderatorId, AccessLevel.ORGANIZER);
      await newReport();
      await newReport({
        targetType: ReportTargetType.MEMBER,
        reportedUserId: moderatorId,
        reason: ReportReason.HARASSMENT,
        ...actioned,
      });
      await newReport({ eventId, reason: ReportReason.VIOLENCE });

      expect(await filedByReason()).toEqual({ SPAM: 1 });
      expect((await safetyOf(DAY)).aboutCaller).toBe(2);
      expect(await filedByReason(otherId)).toEqual({ SPAM: 1, HARASSMENT: 1, VIOLENCE: 1 });
      expect((await safetyOf(DAY, DAY, otherId)).aboutCaller).toBe(0);
    });

    it("still counts them on their day, where they add no more than their status", async () => {
      await newReport({ targetType: ReportTargetType.MEMBER, reportedUserId: moderatorId, ...actioned });

      expect((await safetyOf(DAY)).days[0].outcomes).toEqual({ ...NONE, removed: 1 });
    });

    it("leaves them out of how long moderators took, which would say when theirs got to them", async () => {
      const { id: otherId } = await createModerator(db, SUB_PREFIX);
      await newDecided(1);
      await newDecided(5, { targetType: ReportTargetType.MEMBER, reportedUserId: moderatorId });
      const decidedFor = async (callerId: string) => (await safetyOf(DAY, DAY, callerId)).platform.decided;

      expect(await decidedFor(moderatorId)).toBe(1);
      expect(await decidedFor(otherId)).toBe(2);
    });

    it("counts only those filed in the range", async () => {
      await newReport({ targetType: ReportTargetType.MEMBER, reportedUserId: moderatorId, createdAt: DAY_END });

      expect((await safetyOf(DAY)).aboutCaller).toBe(0);
    });
  });

  it("counts what is open now, and since when moderators have had the oldest", async () => {
    const before = (await safetyOf(DAY)).open;
    const longAgo = new Date("2001-01-01T00:00:00.000Z");
    await newReport();
    await newReport({ queue: ReportQueue.PLATFORM, escalatedAt: NOON });
    await newReport({ queue: ReportQueue.PLATFORM, escalatedAt: longAgo });

    expect((await safetyOf(DAY)).open).toEqual({
      organizers: before.organizers + 1,
      platform: before.platform + 2,
      oldestPlatformSince: longAgo,
    });
  });

  describe("when closed reports are deleted after 30 days", () => {
    // Those that closed before 2 July, 16:00 UTC are gone by now, so 3 July is the first whole day.
    it("refuses a day whose reports may be gone", async () => {
      await expect(service(30).safety(moderatorId, { from: "2018-07-02", to: DAY }, NOW)).rejects.toThrow(
        "2018-07-03 or later",
      );
    });

    it("compares only with days whose reports are still there", async () => {
      const previousOf = async (from: string) =>
        (await service(30).safety(moderatorId, { from, to: "2018-07-05" }, NOW)).platform.previous;

      expect(await previousOf("2018-07-03")).toBeNull();
      expect(await previousOf("2018-07-05")).toEqual({ decided: 0, withinGoal: 0, medianMinutes: null });
    });
  });
});
