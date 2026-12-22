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
  Prisma,
  ReportActorRole,
  ReportClosedReason,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { SafetyMetricsService } from "src/metrics/safety-metrics.service";
import { describeDbSuite, newClient } from "./helpers";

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
  const service = (retentionDays = 365) =>
    new SafetyMetricsService(db as never, { getOrThrow: () => retentionDays } as never);
  const safetyOf = (from: string, to = from) => service().safety({ from, to }, NOW);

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

  beforeEach(() => db.dailyTotals.deleteMany());

  afterEach(async () => {
    await db.report.deleteMany({ where: { id: { in: reportIds.splice(0) } } });
    await db.dailyTotals.deleteMany();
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
      { reason: "HARASSMENT", filed: 1, open: 0, removed: 0, dismissed: 0, targetGone: 1 },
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
    for (const hours of [0, 1, 3, 12, 24, 24.5]) await newDecided(hours);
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

  it("counts intimate images against the deadline each report got", async () => {
    const reason = ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE;
    await newDecided(1, { reason, removalDueAt: NOON });
    await newDecided(1, { reason, removalDueAt: justBefore(NOON) });
    await newReport({ reason, removalDueAt: hoursBefore(5) });

    expect((await safetyOf(DAY)).intimateImages).toEqual({ limitHours: 48, decided: 2, inTime: 1 });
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
      await expect(service(30).safety({ from: "2018-07-02", to: DAY }, NOW)).rejects.toThrow("2018-07-03 or later");
    });

    it("compares only with days whose reports are still there", async () => {
      const previousOf = async (from: string) =>
        (await service(30).safety({ from, to: "2018-07-05" }, NOW)).platform.previous;

      expect(await previousOf("2018-07-03")).toBeNull();
      expect(await previousOf("2018-07-05")).toEqual({ decided: 0, withinGoal: 0, medianMinutes: null });
    });
  });
});
