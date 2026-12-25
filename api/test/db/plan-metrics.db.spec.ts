/**
 * Where the plan's limits get in the way, against a real Postgres. Runs in CI;
 * opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * The suite empties DailyTotals. It lives in 2018, where no other suite has
 * galleries, events or refusals.
 */
import { randomUUID } from "crypto";
import { PlanLimit, Prisma } from "generated/prisma/client";
import { PlanMetricsService } from "src/metrics/plan-metrics.service";
import { EventPlanService } from "src/plans/event-plan.service";
import { ACCOUNT_PLAN_LIMITS } from "src/plans/plans.constants";
import { cleanUp, createEvent, createUser, describeDbSuite, newClient } from "./helpers";

const SUB_PREFIX = "dbtest|plan-metrics|";

/** 10 July 2018 in Toronto, four hours behind UTC. */
const DAY = "2018-07-10";
const DAY_START = new Date("2018-07-10T04:00:00.000Z");
const DAY_END = new Date("2018-07-11T04:00:00.000Z");
const NOON = new Date("2018-07-10T16:00:00.000Z");
const justBefore = (date: Date) => new Date(date.getTime() - 1);
const date = (day: string) => new Date(`${day}T00:00:00.000Z`);
const IN_2018 = { lt: new Date("2019-01-01T00:00:00.000Z") };

const HAPPENED = {
  newAccounts: 0,
  newEvents: 0,
  joins: 0,
  photosAdded: 0,
  galleriesOpened: 0,
  galleriesClosed: 0,
  reportsFiled: 0,
  reportsClosed: 0,
};
const stood = (openEvents: number, photoBytes: bigint) => ({
  accounts: 1,
  suspendedAccounts: 0,
  upcomingEvents: 0,
  openEvents,
  closedEvents: 0,
  suspendedEvents: 0,
  photos: 1,
  photoBytes,
  openReports: 0,
});

describeDbSuite("plan metrics")("the numbers about plans against Postgres", () => {
  const db = newClient();
  const plans = new EventPlanService(db as never);
  const service = new PlanMetricsService(db as never, plans);
  const eventIds: string[] = [];

  const plansOf = (from: string, to = from) => service.plans({ from, to });
  const countedOn = (day: string, standing: object = {}) =>
    db.dailyTotals.create({ data: { day: date(day), ...HAPPENED, ...standing } });
  const refused = (
    day: string,
    limit: PlanLimit,
    count: number,
    eventId: string | null = null,
    limitValue: bigint | null = null,
  ) => db.limitRefusalDay.create({ data: { day: date(day), limit, count, eventId, limitValue } });
  const closed = async (data: Partial<Prisma.GallerySummaryUncheckedCreateInput>) =>
    db.gallerySummary.create({
      data: {
        planId: (await plans.currentPlan("FREE")).id,
        openedAt: new Date("2018-07-01T04:00:00.000Z"),
        closedAt: NOON,
        deactivated: false,
        storageLimitBytes: 1000n,
        members: 1,
        organizers: 1,
        contributors: 0,
        photos: 0,
        bytes: 0n,
        ...data,
      },
    });

  beforeEach(async () => {
    await db.dailyTotals.deleteMany();
    await countedOn("2018-01-01");
  });

  afterEach(async () => {
    await db.gallerySummary.deleteMany({ where: { closedAt: IN_2018 } });
    await db.limitRefusalDay.deleteMany({ where: { day: IN_2018 } });
    await db.dailyTotals.deleteMany();
    await cleanUp(db, eventIds.splice(0), SUB_PREFIX);
  });

  afterAll(() => db.$disconnect());

  it("takes the plan's terms from the plan new events get", async () => {
    const current = await plans.currentPlan("FREE");

    expect((await plansOf(DAY)).plan).toEqual({
      maxActiveEvents: ACCOUNT_PLAN_LIMITS.FREE.maxActiveEvents,
      memberLimit: current.memberLimit,
      storageLimitBytes: current.storageLimitBytes!.toString(),
      galleryDayOptions: plans.galleryWindowOptions(current),
    });
  });

  it("adds up refusals per limit and day, and counts the events they were in", async () => {
    const [full, alsoFull, noRoom] = [randomUUID(), randomUUID(), randomUUID()];
    await refused("2018-07-08", PlanLimit.ACTIVE_EVENTS, 7);
    await refused("2018-07-10", PlanLimit.ACTIVE_EVENTS, 5);
    await refused("2018-07-10", PlanLimit.EVENT_MEMBERS, 2, full);
    await refused("2018-07-11", PlanLimit.EVENT_MEMBERS, 3, full);
    await refused("2018-07-11", PlanLimit.EVENT_MEMBERS, 1, alsoFull);
    await refused("2018-07-11", PlanLimit.EVENT_STORAGE, 4, noRoom);
    await refused("2018-07-12", PlanLimit.EVENT_STORAGE, 100, noRoom);

    const { refusals, refusedEvents, days } = await plansOf("2018-07-10", "2018-07-11");

    expect(refusals).toEqual({
      activeEvents: { value: 5, previous: 7 },
      eventMembers: { value: 6, previous: 0 },
      eventStorage: { value: 4, previous: 0 },
    });
    expect(refusedEvents).toEqual({ eventMembers: 2, eventStorage: 1 });
    expect(days).toMatchObject([
      { day: "2018-07-10", status: "COUNTED", activeEvents: 5, eventMembers: 2, eventStorage: 0 },
      { day: "2018-07-11", status: "COUNTED", activeEvents: 0, eventMembers: 4, eventStorage: 4 },
    ]);
  });

  it("adds up the rows of a day on which a limit changed, and counts their event once", async () => {
    const full = randomUUID();
    await refused(DAY, PlanLimit.EVENT_MEMBERS, 2, full, 50n);
    await refused(DAY, PlanLimit.EVENT_MEMBERS, 3, full, 100n);
    await refused(DAY, PlanLimit.ACTIVE_EVENTS, 4, null, 2n);
    await refused(DAY, PlanLimit.ACTIVE_EVENTS, 1, null, 3n);

    const { refusals, refusedEvents, days } = await plansOf(DAY);

    expect(refusals).toMatchObject({ activeEvents: { value: 5 }, eventMembers: { value: 5 } });
    expect(refusedEvents).toEqual({ eventMembers: 1, eventStorage: 0 });
    expect(days).toMatchObject([{ day: DAY, activeEvents: 5, eventMembers: 5, eventStorage: 0 }]);
  });

  it("answers null, not zero, for what was never recorded", async () => {
    await db.dailyTotals.deleteMany();
    await countedOn(DAY);
    await refused("2018-07-09", PlanLimit.ACTIVE_EVENTS, 7);
    await refused(DAY, PlanLimit.ACTIVE_EVENTS, 1);

    const { refusals, days } = await plansOf("2018-07-09", DAY);

    expect(refusals.activeEvents).toEqual({ value: 1, previous: null });
    expect(days).toEqual([
      {
        day: "2018-07-09",
        status: "BEFORE_COLLECTION",
        activeEvents: null,
        eventMembers: null,
        eventStorage: null,
        freedBytes: null,
        photoBytes: null,
      },
      {
        day: DAY,
        status: "PARTIAL",
        activeEvents: 1,
        eventMembers: 0,
        eventStorage: 0,
        freedBytes: "0",
        photoBytes: null,
      },
    ]);
  });

  it("says what was stored on the days that were measured", async () => {
    await countedOn("2018-07-09", stood(3, 5_000_000_000n));
    await countedOn("2018-07-10", stood(4, 6_000_000_000n));
    // Filled in later: what was stored that night can't be known any more.
    await countedOn("2018-07-11");

    const { storage, storageBefore, days } = await plansOf("2018-07-10", "2018-07-12");

    expect(storage).toEqual({ day: "2018-07-10", photoBytes: "6000000000", openEvents: 4 });
    expect(storageBefore).toEqual({ day: "2018-07-09", photoBytes: "5000000000", openEvents: 3 });
    expect(days.map(({ photoBytes }) => photoBytes)).toEqual(["6000000000", null, null]);
  });

  it("says how full galleries were when they closed", async () => {
    await closed({ bytes: 0n, members: 0 });
    await closed({ bytes: 249n, members: 10 });
    await closed({ bytes: 250n, members: 11 });
    await closed({ bytes: 899n, members: 20 });
    await closed({ bytes: 900n, members: 21 });
    await closed({ bytes: 1200n, members: 30 });
    await closed({ bytes: 9_000_000_000n, members: 30, storageLimitBytes: null });
    // Neither counts: one never opened, the other closed the day after.
    await closed({ bytes: 5n, openedAt: null, deactivated: true });
    await closed({ bytes: 5n, closedAt: DAY_END });
    await closed({ bytes: 70n, closedAt: justBefore(DAY_START) });

    const { closedGalleries, freedBytes, days } = await plansOf(DAY);

    expect(closedGalleries).toEqual({
      galleries: 7,
      averageBytes: "1285714785",
      medianBytes: "899",
      byShareOfLimit: [
        { fromPercent: 0, toPercent: 25, galleries: 2 },
        { fromPercent: 25, toPercent: 50, galleries: 1 },
        { fromPercent: 50, toPercent: 75, galleries: 0 },
        { fromPercent: 75, toPercent: 90, galleries: 1 },
        { fromPercent: 90, toPercent: null, galleries: 2 },
      ],
      withoutLimit: 1,
      bySize: [
        { from: 0, to: 10, galleries: 2, averageBytes: "124" },
        { from: 11, to: 20, galleries: 2, averageBytes: "574" },
        { from: 21, to: null, galleries: 3, averageBytes: "3000000700" },
      ],
    });
    expect(freedBytes).toEqual({ value: "9000003498", previous: "70" });
    expect(days[0].freedBytes).toBe("9000003498");
  });

  it("has no average or median when no gallery closed", async () => {
    const { closedGalleries } = await plansOf(DAY);

    expect(closedGalleries).toMatchObject({ galleries: 0, averageBytes: null, medianBytes: null });
    expect(closedGalleries.bySize[0].averageBytes).toBeNull();
  });

  it("counts the lengths picked for the events made in the range, closed since or not", async () => {
    const creatorId = await createUser(db, SUB_PREFIX);
    const made = async (galleryWindowDays: number | null, event: Partial<Prisma.EventUncheckedCreateInput>) =>
      eventIds.push(await createEvent(db, { creatorId, galleryWindowDays, ...event }));
    const [shortest] = plans.galleryWindowOptions(await plans.currentPlan("FREE"));
    await made(shortest, { createdAt: DAY_START });
    await made(shortest, { createdAt: justBefore(DAY_END), galleryClosedAt: new Date("2018-07-20T04:00:00Z") });
    await made(shortest, { createdAt: justBefore(DAY_START) });
    await made(shortest, { createdAt: DAY_END });
    await made(5, { createdAt: NOON, galleryClosedAt: NOON });
    await made(null, { createdAt: NOON });

    const { galleryLengths, plan } = await plansOf(DAY);

    expect(galleryLengths.map(({ days }) => days)).toEqual([
      ...[...new Set([...plan.galleryDayOptions, 5])].sort((a, b) => a - b),
      null,
    ]);
    expect(galleryLengths.filter(({ events }) => events > 0)).toEqual(
      [
        { days: shortest, events: 2 },
        { days: 5, events: 1 },
        { days: null, events: 1 },
      ].sort((a, b) => (a.days ?? 99) - (b.days ?? 99)),
    );
  });
});
