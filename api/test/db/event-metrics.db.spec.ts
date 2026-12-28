/**
 * How events turned out, against a real Postgres. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * The suite empties DailyTotals. It lives in 2018, where no other suite has
 * galleries; the open ones are counted in the whole database, so those numbers
 * are compared with the ones before.
 */
import { AccessLevel, Prisma } from "generated/prisma/client";
import { EventMetricsService } from "src/metrics/event-metrics.service";
import { EventPlanService } from "src/plans/event-plan.service";
import { cleanUp, createEvent, createUser, describeDbSuite, newClient } from "./helpers";

const SUB_PREFIX = "dbtest|event-metrics|";

/** Opened at midnight on 1 July 2018 in Toronto, and closed at the end of the 7th. */
const OPENED = new Date("2018-07-01T04:00:00.000Z");
const CLOSED = new Date("2018-07-08T03:59:59.999Z");
const CLOSED_ON = "2018-07-07";
const at = (time: string) => new Date(time);
const date = (day: string) => new Date(`${day}T00:00:00.000Z`);

const TOTALS = {
  newAccounts: 0,
  newEvents: 0,
  joins: 0,
  photosAdded: 0,
  galleriesOpened: 0,
  galleriesClosed: 0,
  reportsFiled: 0,
  reportsClosed: 0,
};

describeDbSuite("event metrics")("the numbers about events against Postgres", () => {
  const db = newClient();
  const service = new EventMetricsService(db as never, new EventPlanService(db as never));
  const eventIds: string[] = [];
  let hostId: string;
  let planId: string;

  const eventsOf = (from: string, to = from) => service.events({ from, to });

  /** A closed gallery of the host's, and its event unless that is deleted. */
  const newClosed = async ({
    summary = {},
    event = {},
    deleted = false,
  }: {
    summary?: Partial<Prisma.GallerySummaryUncheckedCreateInput>;
    event?: Partial<Prisma.EventUncheckedCreateInput>;
    deleted?: boolean;
  } = {}) => {
    const eventId = await createEvent(db, {
      creatorId: hostId,
      timezone: "America/Toronto",
      galleryOpensAt: OPENED,
      galleryClosesAt: CLOSED,
      galleryClosedAt: CLOSED,
      galleryWindowDays: 7,
      ...event,
    });
    if (deleted) await db.event.delete({ where: { id: eventId } });
    else eventIds.push(eventId);
    await db.gallerySummary.create({
      data: {
        eventId: deleted ? null : eventId,
        planId,
        openedAt: OPENED,
        closedAt: CLOSED,
        deactivated: false,
        members: 1,
        organizers: 1,
        contributors: 0,
        photos: 0,
        bytes: 0n,
        ...summary,
      },
    });
    return eventId;
  };

  const recordingBegan = (day: string) => db.dailyTotals.create({ data: { day: date(day), ...TOTALS } });

  beforeEach(async () => {
    await db.dailyTotals.deleteMany();
    hostId = await createUser(db, SUB_PREFIX);
    planId = (await new EventPlanService(db as never).currentPlan("FREE")).id;
    await recordingBegan("2018-01-01");
  });

  afterEach(async () => {
    await db.gallerySummary.deleteMany({ where: { closedAt: { lt: at("2019-01-01T00:00:00Z") } } });
    await db.dailyTotals.deleteMany();
    await cleanUp(db, eventIds.splice(0), SUB_PREFIX);
  });

  afterAll(() => db.$disconnect());

  it("counts the galleries that closed, and how far each had come", async () => {
    await newClosed({ summary: { members: 1, organizers: 1, contributors: 1, photos: 2 } });
    await newClosed({ summary: { members: 4, organizers: 1, contributors: 3, photos: 10 } });
    await newClosed({ summary: { members: 5, organizers: 2, contributors: 2, photos: 20 } });
    await newClosed({ summary: { members: 9, organizers: 1, contributors: 3, photos: 30 }, deleted: true });
    // Called off before it opened: there was never anything to come alive.
    await newClosed({ summary: { openedAt: null, deactivated: true } });

    const { totals, steps, liveContributors } = await eventsOf(CLOSED_ON);

    expect(liveContributors).toBe(3);
    expect(totals).toEqual({
      closed: { value: 4, previous: 0 },
      live: { value: 2, previous: 0 },
      guests: { value: 14, previous: 0 },
      photos: { value: 62, previous: 0 },
    });
    expect(steps).toEqual({ closed: 4, hadGuest: 3, fiveOrMoreMembers: 2, fiveOrMoreMembersAndLive: 1 });
  });

  it("puts a gallery on the Toronto day it closed", async () => {
    await newClosed();
    await newClosed({ summary: { closedAt: at("2018-07-08T04:00:00.000Z"), contributors: 5 } });

    expect((await eventsOf(CLOSED_ON, "2018-07-09")).days).toEqual([
      { day: CLOSED_ON, status: "COUNTED", closed: 1, live: 0 },
      { day: "2018-07-08", status: "COUNTED", closed: 1, live: 1 },
      { day: "2018-07-09", status: "COUNTED", closed: 0, live: 0 },
    ]);
  });

  describe("when recording began in the range", () => {
    beforeEach(async () => {
      await db.dailyTotals.deleteMany();
      await recordingBegan(CLOSED_ON);
    });

    it("tells apart the days before, the day it began and a day with nothing", async () => {
      await newClosed({ summary: { closedAt: at("2018-07-06T12:00:00Z") } });
      await newClosed();

      const { range, totals, steps, firstGuest, days } = await eventsOf("2018-07-06", "2018-07-08");

      expect(days).toEqual([
        { day: "2018-07-06", status: "BEFORE_COLLECTION", closed: null, live: null },
        { day: CLOSED_ON, status: "PARTIAL", closed: 1, live: 0 },
        { day: "2018-07-08", status: "COUNTED", closed: 0, live: 0 },
      ]);
      expect(range).toMatchObject({ collectedFrom: CLOSED_ON, daysCounted: 2 });
      // The one from before is in no number: its day is not known in full.
      expect(totals.closed).toEqual({ value: 1, previous: null });
      expect(steps.closed).toBe(1);
      expect(firstGuest.afterOrNever.galleries).toBe(1);
    });

    it("knows nothing about a range before it", async () => {
      await newClosed({ summary: { closedAt: at("2018-07-06T12:00:00Z") } });

      const { totals, photoArrival } = await eventsOf("2018-07-05", "2018-07-06");

      expect(totals.closed).toEqual({ value: null, previous: null });
      expect(photoArrival).toEqual([]);
    });

    it("compares only with days that were recorded from start to end", async () => {
      await newClosed({ summary: { closedAt: at("2018-07-08T12:00:00Z") } });

      expect((await eventsOf("2018-07-08")).totals.closed.previous).toBeNull();
      expect((await eventsOf("2018-07-09")).totals.closed).toEqual({ value: 0, previous: 1 });
    });
  });

  it("sorts galleries by when the first guest joined, on the event's own calendar", async () => {
    const join = async (eventId: string, times: string[]) => {
      await db.eventAccess.create({
        data: { eventId, userId: hostId, accessLevel: AccessLevel.ORGANIZER, createdAt: at("2018-06-01T12:00:00Z") },
      });
      for (const time of times) {
        const userId = await createUser(db, SUB_PREFIX);
        await db.eventAccess.create({
          data: { eventId, userId, accessLevel: AccessLevel.PARTICIPANT, createdAt: at(time) },
        });
      }
    };
    // Vancouver is three hours behind: its 1 July begins at 07:00 UTC.
    const vancouver = { timezone: "America/Vancouver" };
    const opened = { openedAt: at("2018-07-01T07:00:00Z") };
    await join(await newClosed({ event: vancouver, summary: { ...opened, contributors: 3 } }), [
      "2018-07-03T12:00:00Z",
      "2018-07-01T06:59:59Z",
    ]);
    await join(await newClosed({ event: vancouver, summary: opened }), ["2018-07-02T06:59:59Z"]);
    await join(await newClosed({ event: vancouver, summary: { ...opened, contributors: 4 } }), [
      "2018-07-02T07:00:00Z",
    ]);
    await join(await newClosed({ event: vancouver, summary: opened }), []);
    await newClosed({ deleted: true });

    expect((await eventsOf(CLOSED_ON)).firstGuest).toEqual({
      dayBeforeOrEarlier: { galleries: 1, live: 1 },
      onTheDay: { galleries: 1, live: 0 },
      afterOrNever: { galleries: 2, live: 1 },
    });
  });

  it("adds up on which of its days a gallery's photos came, per length", async () => {
    const photoDays = (days: [string, number][]) => ({
      photoDays: { create: days.map(([day, photos]) => ({ day: date(day), photos })) },
    });
    await newClosed({
      summary: photoDays([
        ["2018-07-01", 5],
        ["2018-07-07", 1],
      ]),
    });
    await newClosed({
      summary: photoDays([
        ["2018-07-01", 3],
        ["2018-07-02", 2],
      ]),
    });
    // A photo from after midnight in Toronto, on a western gallery's last evening, stays on its last day.
    await newClosed({
      event: { timezone: "America/Vancouver", galleryWindowDays: 3 },
      summary: {
        openedAt: at("2018-07-01T07:00:00.000Z"),
        closedAt: at("2018-07-04T06:59:59.999Z"),
        ...photoDays([
          ["2018-07-02", 4],
          ["2018-07-04", 6],
        ]),
      },
    });
    await newClosed({ summary: { deactivated: true, ...photoDays([["2018-07-01", 100]]) } });
    await newClosed({ deleted: true, summary: photoDays([["2018-07-01", 100]]) });

    expect((await eventsOf("2018-07-01", CLOSED_ON)).photoArrival).toEqual([
      { galleryDays: 3, galleries: 1, photos: 10, byDay: [0, 4, 6] },
      { galleryDays: 7, galleries: 2, photos: 11, byDay: [8, 2, 0, 0, 0, 0, 1] },
    ]);
  });

  it("leaves out a gallery that got days back after a suspension, whose photos would all land on its last day", async () => {
    // Open for 3 days, suspended on the first and restored on 11 July: it closed at the end of the 13th.
    await newClosed({
      event: { galleryWindowDays: 3 },
      summary: {
        closedAt: at("2018-07-14T03:59:59.999Z"),
        photoDays: {
          create: [
            { day: date("2018-07-01"), photos: 1 },
            { day: date("2018-07-11"), photos: 1 },
            { day: date("2018-07-12"), photos: 2 },
            { day: date("2018-07-13"), photos: 1 },
          ],
        },
      },
    });

    const { photoArrival, totals } = await eventsOf("2018-07-13");

    expect(photoArrival).toEqual([]);
    expect(totals.closed.value).toBe(1);
  });

  it("counts an eastern gallery's first evening as its first day", async () => {
    // Midnight in Halifax is still the evening before in Toronto.
    await newClosed({
      event: { timezone: "America/Halifax", galleryWindowDays: 3 },
      summary: {
        openedAt: at("2018-07-01T03:00:00Z"),
        closedAt: at("2018-07-04T02:59:59.999Z"),
        photoDays: {
          create: [
            { day: date("2018-06-30"), photos: 1 },
            { day: date("2018-07-01"), photos: 2 },
          ],
        },
      },
    });

    expect((await eventsOf("2018-07-03")).photoArrival[0].byDay).toEqual([3, 0, 0]);
  });

  it("counts the galleries open now by their members, and full ones by their own plan's limit", async () => {
    const before = (await eventsOf(CLOSED_ON)).openGalleries;
    const { memberLimit } = before;
    const open = async (members: number, state: Partial<Prisma.EventUncheckedCreateInput> = {}) => {
      const eventId = await createEvent(db, { creatorId: hostId, galleryOpensAt: OPENED, ...state });
      eventIds.push(eventId);
      const userIds = await Promise.all(Array.from({ length: members }, () => createUser(db, SUB_PREFIX)));
      await db.eventAccess.createMany({ data: userIds.map((userId) => ({ eventId, userId })) });
    };
    await open(0);
    await open(5);
    await open(6);
    await open(11);
    await open(memberLimit! - 1);
    await open(memberLimit!);
    await open(5, { galleryOpensAt: at("2099-01-01T00:00:00Z") });
    await open(5, { galleryClosesAt: CLOSED });

    const after = (await eventsOf(CLOSED_ON)).openGalleries;

    expect(after.bySize.map(({ from, to }) => [from, to])).toEqual([
      [0, 5],
      [6, 10],
      [11, 20],
      [21, null],
    ]);
    expect(after.bySize.map(({ galleries }, index) => galleries - before.bySize[index].galleries)).toEqual([
      2, 1, 1, 1,
    ]);
    expect(after.full - before.full).toBe(1);
  });
});
