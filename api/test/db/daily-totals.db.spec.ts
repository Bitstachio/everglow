/**
 * The nightly totals against a real Postgres: which day a thing counts toward,
 * days with a clock change, missed nights, and running twice. Runs in CI;
 * opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * never one whose totals matter: the suite empties DailyTotals. It lives in
 * 2019, where no other suite has rows, so what happened on a day is only what
 * a test made. How things stand counts the whole database, so those numbers are
 * compared with the night before.
 */
import {
  AccessLevel,
  PhotoStatus,
  Prisma,
  ReportActorRole,
  ReportClosedReason,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { GalleryCloseService } from "src/photos/gallery-close.service";
import { EventPlanService, eventsInGalleryState } from "src/plans/event-plan.service";
import { GALLERY_STATES, galleryStateOf } from "src/plans/plans.constants";
import { DAILY_TOTALS_MAX_DAYS, DailyTotalsService } from "src/totals/daily-totals.service";
import { cleanUp, createEvent, createPhoto, createUser, describeDbSuite, newClient, quietLogger } from "./helpers";

const SUB_PREFIX = "dbtest|daily-totals|";
const DAY_MS = 24 * 60 * 60 * 1000;

/** 10 July 2019 in Toronto, four hours behind UTC, and the night after it. */
const DAY = "2019-07-10";
const DAY_START = new Date("2019-07-10T04:00:00.000Z");
const DAY_END = new Date("2019-07-11T04:00:00.000Z");
const NIGHT = new Date("2019-07-11T04:20:00.000Z");
const EVENING = new Date("2019-07-11T01:30:00.000Z");
const LONG_BEFORE = new Date("2019-01-01T12:00:00.000Z");
const nightsLater = (nights: number) => new Date(NIGHT.getTime() + nights * DAY_MS);
const justBefore = (date: Date) => new Date(date.getTime() - 1);

const NOTHING_HAPPENED = {
  newAccounts: 0,
  newEvents: 0,
  joins: 0,
  photosAdded: 0,
  galleriesOpened: 0,
  galleriesClosed: 0,
  reportsFiled: 0,
  reportsClosed: 0,
};
const NOT_MEASURED = {
  accounts: null,
  suspendedAccounts: null,
  upcomingEvents: null,
  openEvents: null,
  closedEvents: null,
  suspendedEvents: null,
  photos: null,
  photoBytes: null,
  openReports: null,
};

describeDbSuite("daily totals")("the daily totals against Postgres", () => {
  const db = newClient();
  const other = newClient();
  const eventIds: string[] = [];
  const totals = new DailyTotalsService(db as never);
  let hostId: string;
  let guestId: string;

  const newUser = async (data: Prisma.UserUpdateInput = {}) => {
    const id = await createUser(db, SUB_PREFIX);
    await db.user.update({ where: { id }, data: { createdAt: LONG_BEFORE, ...data } });
    return id;
  };

  /** An event of the host's, made and opened long ago and closing long after, unless the state says otherwise. */
  const newEvent = async (state: Partial<Prisma.EventUncheckedCreateInput> = {}) => {
    const eventId = await createEvent(db, {
      creatorId: hostId,
      createdAt: LONG_BEFORE,
      galleryOpensAt: LONG_BEFORE,
      galleryClosesAt: new Date("2019-12-01T05:00:00.000Z"),
      ...state,
    });
    eventIds.push(eventId);
    return eventId;
  };

  const newReport = (eventId: string, data: Partial<Prisma.ReportUncheckedCreateInput>) =>
    db.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        targetType: ReportTargetType.EVENT,
        reason: ReportReason.OTHER,
        createdAt: LONG_BEFORE,
        ...data,
      },
    });

  const totalsOf = (day: string) => db.dailyTotals.findUnique({ where: { day: new Date(`${day}T00:00:00Z`) } });
  const daysWritten = async () =>
    (await db.dailyTotals.findMany({ orderBy: { day: "asc" } })).map(({ day }) => day.toISOString().slice(0, 10));

  const closeDueGalleries = (now: Date) =>
    new GalleryCloseService(
      db as never,
      { purgeObjects: () => Promise.resolve({ requested: 0, deleted: 0, failed: 0 }) } as never,
      new EventPlanService(db as never),
      { getOrThrow: () => 100 } as never,
      quietLogger() as never,
    ).closeDueGalleries(now);

  beforeEach(async () => {
    await db.dailyTotals.deleteMany();
    hostId = await newUser();
    guestId = await newUser();
  });

  afterEach(async () => {
    await db.gallerySummary.deleteMany({ where: { closedAt: { lt: new Date("2020-01-01") } } });
    await db.dailyTotals.deleteMany();
    await cleanUp(db, eventIds.splice(0), SUB_PREFIX);
  });

  afterAll(() => Promise.all([db.$disconnect(), other.$disconnect()]));

  it("counts what happened from midnight to midnight in Toronto, and nothing around it", async () => {
    for (const at of [justBefore(DAY_START), DAY_START, EVENING, justBefore(DAY_END), DAY_END]) {
      await newUser({ createdAt: at });
      const eventId = await newEvent({
        createdAt: at,
        galleryOpensAt: at,
        galleryClosesAt: new Date(at.getTime() + 7 * DAY_MS),
      });
      await newEvent({ galleryClosesAt: at });
      await db.eventAccess.create({
        data: { eventId, userId: hostId, accessLevel: AccessLevel.ORGANIZER, createdAt: at },
      });
      await db.eventAccess.create({
        data: { eventId, userId: guestId, accessLevel: AccessLevel.PARTICIPANT, createdAt: at },
      });
      await createPhoto(db, eventId, guestId, { createdAt: at });
      await createPhoto(db, eventId, guestId, { createdAt: at, status: PhotoStatus.PENDING });
      await newReport(eventId, { createdAt: at });
      await newReport(eventId, { status: ReportStatus.DISMISSED, resolvedAt: at });
      await newReport(eventId, {
        status: ReportStatus.TARGET_GONE,
        closedReason: ReportClosedReason.REPLACED,
        closedByRole: ReportActorRole.SYSTEM,
        resolvedAt: at,
      });
    }

    await expect(totals.writeMissingDays(NIGHT)).resolves.toEqual({ daysWritten: 1, missedDays: 0 });

    // The three in the middle. The creator's own access is no join, an unfinished
    // upload no photo, and a replaced report not a closed one.
    expect(await totalsOf(DAY)).toMatchObject({
      newAccounts: 3,
      newEvents: 3,
      joins: 3,
      photosAdded: 3,
      galleriesOpened: 3,
      galleriesClosed: 3,
      reportsFiled: 3,
      reportsClosed: 3,
    });
  });

  it.each([
    ["23 hours, when the clocks go forward", "2019-03-10", "2019-03-10T05:00:00Z", "2019-03-11T04:00:00Z", 23],
    ["25 hours, when they go back", "2019-11-03", "2019-11-03T04:00:00Z", "2019-11-04T05:00:00Z", 25],
  ])("counts a day of %s", async (_, day, start, end, hours) => {
    const [from, until] = [new Date(start), new Date(end)];
    expect((until.getTime() - from.getTime()) / (60 * 60 * 1000)).toBe(hours);
    const eventId = await newEvent();
    for (const at of [justBefore(from), from, justBefore(until), until]) {
      await createPhoto(db, eventId, guestId, { createdAt: at });
    }

    await totals.writeMissingDays(new Date(until.getTime() + 20 * 60 * 1000));

    expect(await daysWritten()).toEqual([day]);
    expect(await totalsOf(day)).toMatchObject({ photosAdded: 2 });
  });

  describe("of a gallery that ended before the night", () => {
    it("still counts its last day's photos, which the close job has removed by then", async () => {
      // Closes at the end of the day, as galleries do.
      const eventId = await newEvent({ galleryClosesAt: justBefore(DAY_END) });
      await createPhoto(db, eventId, guestId, { createdAt: EVENING });
      await createPhoto(db, eventId, guestId, { createdAt: EVENING });
      const reported = await createPhoto(db, eventId, guestId, { createdAt: EVENING });
      await newReport(eventId, { targetType: ReportTargetType.PHOTO, photoId: reported });
      await createPhoto(db, eventId, guestId, { createdAt: LONG_BEFORE });

      await closeDueGalleries(DAY_END);
      // The reported one is kept, and must not count twice.
      expect(await db.photo.count({ where: { eventId } })).toBe(1);
      await totals.writeMissingDays(NIGHT);

      expect(await totalsOf(DAY)).toMatchObject({ photosAdded: 3, galleriesClosed: 1, galleriesOpened: 0 });
    });

    it("counts a suspended event's photos once, and as stored for as long as they are kept", async () => {
      const heldOn = async (day: string) =>
        (({ photos, photoBytes }) => ({ photos, photoBytes }))((await totalsOf(day))!);
      await totals.writeMissingDays(NIGHT);
      const before = await heldOn(DAY);
      const night = nightsLater(1);
      const nextDayEnd = new Date(DAY_END.getTime() + DAY_MS);
      const eventId = await newEvent({ galleryClosesAt: justBefore(nextDayEnd), suspendedAt: EVENING });
      await createPhoto(db, eventId, guestId, { createdAt: nightsLater(0) });
      await createPhoto(db, eventId, guestId, { createdAt: nightsLater(0) });

      await closeDueGalleries(night);
      await totals.writeMissingDays(night);

      expect(await totalsOf("2019-07-11")).toMatchObject({ photosAdded: 2, galleriesClosed: 1 });
      expect(await heldOn("2019-07-11")).toEqual({
        photos: before.photos! + 2,
        photoBytes: before.photoBytes! + 2048n,
      });

      await db.event.update({ where: { id: eventId }, data: { suspendedAt: null } });
      await closeDueGalleries(nightsLater(2));
      await totals.writeMissingDays(nightsLater(2));

      expect(await totalsOf("2019-07-12")).toMatchObject({ photosAdded: 0, galleriesClosed: 0 });
      expect(await heldOn("2019-07-12")).toEqual(before);
    });

    it("counts it as opened and closed after its event is deleted", async () => {
      const eventId = await newEvent({ galleryOpensAt: DAY_START, galleryClosesAt: EVENING });
      await createPhoto(db, eventId, guestId, { createdAt: DAY_START });
      await closeDueGalleries(DAY_END);
      await db.event.delete({ where: { id: eventId } });

      await totals.writeMissingDays(NIGHT);

      expect(await totalsOf(DAY)).toMatchObject({ photosAdded: 1, galleriesOpened: 1, galleriesClosed: 1 });
    });

    it.each([
      ["before", false],
      ["after", true],
    ])("counts one deactivated while upcoming as neither, %s the close job ran", async (_, closed) => {
      await newEvent({ galleryOpensAt: justBefore(DAY_END), galleryClosesAt: EVENING, deactivatedAt: EVENING });
      if (closed) await closeDueGalleries(DAY_END);

      await totals.writeMissingDays(NIGHT);

      expect(await totalsOf(DAY)).toMatchObject({ galleriesOpened: 0, galleriesClosed: 0 });
    });
  });

  it("measures how things stand when it runs", async () => {
    await totals.writeMissingDays(NIGHT);
    const before = await totalsOf(DAY);

    await newUser();
    await newUser({ suspendedAt: LONG_BEFORE });
    await newUser({ suspendedAt: LONG_BEFORE, deletionStartedAt: LONG_BEFORE });
    const night = nightsLater(1);
    const open = await newEvent();
    await newEvent({ suspendedAt: LONG_BEFORE });
    await newEvent({ galleryOpensAt: nightsLater(2) });
    await newEvent({ galleryClosesAt: justBefore(night) });
    // Two photos of this size are more bytes than a 32-bit number holds.
    await createPhoto(db, open, guestId, { createdAt: LONG_BEFORE, sizeBytes: 2_000_000_000 });
    await createPhoto(db, open, guestId, { createdAt: LONG_BEFORE, sizeBytes: 2_000_000_000 });
    await createPhoto(db, open, guestId, { createdAt: LONG_BEFORE, status: PhotoStatus.PENDING });
    await newReport(open, {});
    await newReport(open, { status: ReportStatus.DISMISSED, resolvedAt: LONG_BEFORE });

    await totals.writeMissingDays(night);

    // A suspended account or event also counts among the others.
    expect(await totalsOf("2019-07-11")).toMatchObject({
      accounts: before!.accounts! + 2,
      suspendedAccounts: before!.suspendedAccounts! + 1,
      upcomingEvents: before!.upcomingEvents! + 1,
      openEvents: before!.openEvents! + 2,
      closedEvents: before!.closedEvents! + 1,
      suspendedEvents: before!.suspendedEvents! + 1,
      photos: before!.photos! + 2,
      photoBytes: before!.photoBytes! + 4_000_000_000n,
      openReports: before!.openReports! + 1,
    });
  });

  it("finds events by the gallery state every response gives them", async () => {
    const past = justBefore(NIGHT);
    const future = nightsLater(1);
    for (const galleryOpensAt of [past, NIGHT, future]) {
      for (const galleryClosesAt of [null, past, NIGHT, future]) {
        for (const galleryClosedAt of [null, past])
          await newEvent({ galleryOpensAt, galleryClosesAt, galleryClosedAt });
      }
    }
    const events = await db.event.findMany({ where: { id: { in: eventIds } } });

    for (const state of Object.values(GALLERY_STATES)) {
      const found = await db.event.findMany({
        where: { AND: [{ id: { in: eventIds } }, eventsInGalleryState(state, NIGHT)] },
      });
      const expected = events.filter((event) => galleryStateOf(event, NIGHT) === state);
      expect(expected.length).toBeGreaterThan(0);
      expect(found.map(({ id }) => id).sort()).toEqual(expected.map(({ id }) => id).sort());
    }
  });

  describe("run again", () => {
    it("leaves a day it has written alone", async () => {
      await newUser({ createdAt: EVENING });
      await totals.writeMissingDays(NIGHT);
      const written = await totalsOf(DAY);
      await newUser({ createdAt: EVENING });

      await expect(totals.writeMissingDays(NIGHT)).resolves.toEqual({ daysWritten: 0, missedDays: 0 });

      expect(await totalsOf(DAY)).toEqual(written);
      expect(await daysWritten()).toEqual([DAY]);
    });

    it("writes the day once when two instances run at the same time", async () => {
      await newUser({ createdAt: EVENING });

      const runs = await Promise.all([
        totals.writeMissingDays(NIGHT),
        new DailyTotalsService(other as never).writeMissingDays(NIGHT),
      ]);

      expect(runs.reduce((sum, run) => sum + run.daysWritten, 0)).toBe(1);
      expect(await totalsOf(DAY)).toMatchObject({ newAccounts: 1, accounts: expect.any(Number) as number });
    });
  });

  describe("missed nights", () => {
    it("writes last night only the first time it ever runs", async () => {
      await newUser({ createdAt: justBefore(DAY_START) });

      await totals.writeMissingDays(NIGHT);

      expect(await daysWritten()).toEqual([DAY]);
    });

    it("get what happened, and null for how things stood", async () => {
      await totals.writeMissingDays(NIGHT);
      await newUser({ createdAt: nightsLater(1) });

      await expect(totals.writeMissingDays(nightsLater(3))).resolves.toEqual({ daysWritten: 3, missedDays: 2 });

      expect(await daysWritten()).toEqual([DAY, "2019-07-11", "2019-07-12", "2019-07-13"]);
      expect(await totalsOf("2019-07-11")).toMatchObject({ ...NOTHING_HAPPENED, ...NOT_MEASURED });
      expect(await totalsOf("2019-07-12")).toMatchObject({ ...NOTHING_HAPPENED, ...NOT_MEASURED, newAccounts: 1 });
      expect(await totalsOf("2019-07-13")).toMatchObject({ accounts: expect.any(Number) as number });
    });

    it("stay without a row further back than the maximum", async () => {
      await totals.writeMissingDays(NIGHT);

      await expect(totals.writeMissingDays(nightsLater(60))).resolves.toEqual({
        daysWritten: DAILY_TOTALS_MAX_DAYS,
        missedDays: DAILY_TOTALS_MAX_DAYS - 1,
      });

      expect(await daysWritten()).toHaveLength(1 + DAILY_TOTALS_MAX_DAYS);
      await expect(totals.writeMissingDays(nightsLater(60))).resolves.toEqual({ daysWritten: 0, missedDays: 0 });
    });
  });

  it("can't hold a day measured in part", async () => {
    await expect(
      db.dailyTotals.create({ data: { day: new Date("2019-07-01"), ...NOTHING_HAPPENED, accounts: 5 } }),
    ).rejects.toThrow("DailyTotals_measured_together");
  });

  it("writes nothing when a part of it fails, and all of it on the next run", async () => {
    const failing = db.$extends({
      query: { dailyTotals: { updateMany: () => Promise.reject(new Error("connection reset")) } },
    });

    await expect(new DailyTotalsService(failing as never).writeMissingDays(NIGHT)).rejects.toThrow("connection reset");
    expect(await daysWritten()).toEqual([]);

    await totals.writeMissingDays(NIGHT);
    expect(await totalsOf(DAY)).toMatchObject({ accounts: expect.any(Number) as number });
  });
});
