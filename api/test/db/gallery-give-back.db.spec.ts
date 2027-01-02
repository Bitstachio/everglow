/**
 * Restoring a suspended event against a real Postgres: its gallery gets back
 * the days it lost, and nothing the close job, the nightly totals or the
 * reminders did in the meantime counts twice. S3 is a stub. Runs in CI; opt-in
 * locally like the other suites here.
 *
 * The jobs look at every event in the database, so assertions only look at
 * this suite's rows. The totals are read for a day long past, on which nothing
 * else in the database happened.
 */
import {
  AccessLevel,
  DevicePlatform,
  Prisma,
  ReportQueue,
  ReportReason,
  ReportTargetType,
} from "generated/prisma/client";
import { reportingDay } from "src/common/utils/reporting-day";
import { eventForPhotoVisibilityInclude } from "src/moderation/moderation.types";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { EventLookupService } from "src/moderation/platform/event-lookup.service";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { ReportsService } from "src/moderation/reports.service";
import { NotificationPreferencesService } from "src/notifications/notification-preferences.service";
import { NotificationsService } from "src/notifications/notifications.service";
import { GalleryCloseService } from "src/photos/gallery-close.service";
import { GalleryClosingReminderService } from "src/photos/gallery-closing-reminder.service";
import { EventPlanService } from "src/plans/event-plan.service";
import { GALLERY_STATES, galleryStateOf } from "src/plans/plans.constants";
import { DailyTotalsService } from "src/totals/daily-totals.service";
import {
  accountAsShown,
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createModerator,
  createPhoto,
  createUser,
  describeDbSuite,
  eventAsShown,
  newClient,
  outcomeOf,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|give-back|";
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

describeDbSuite("gallery give back")("giving a gallery its days back against Postgres", () => {
  const a = newClient();
  const b = newClient();
  const eventIds: string[] = [];
  let moderatorId: string;
  let hostId: string;
  let guestId: string;

  const daysFromNow = (days: number) => new Date(Date.now() + days * DAY_MS);
  const enforcementOn = (prisma: unknown) =>
    new PlatformEnforcementService(prisma as never, {} as never, {} as never, {} as never, quietLogger() as never);
  const restore = async (eventId: string, prisma: unknown = a) =>
    enforcementOn(prisma).restoreEvent(eventId, moderatorId, await eventAsShown(b, eventId, "RESTORE"));
  const closeJobOn = (prisma: unknown, plans = new EventPlanService(prisma as never)) =>
    new GalleryCloseService(
      prisma as never,
      { purgeObjects: () => Promise.resolve({ requested: 0, deleted: 0, failed: 0 }) } as never,
      plans,
      { getOrThrow: () => 100 } as never,
      quietLogger() as never,
    );
  const closeDueGalleries = (now: Date = new Date()) => closeJobOn(a).closeDueGalleries(now);

  const eventOf = (eventId: string) => a.event.findUniqueOrThrow({ where: { id: eventId } });
  const stateOf = async (eventId: string) => galleryStateOf(await eventOf(eventId));
  const photosLeft = (eventId: string) => a.photo.count({ where: { eventId } });
  const summaryOf = (eventId: string) => a.gallerySummary.findUnique({ where: { eventId } });

  /** Open since ten days ago and closed yesterday, suspended three days before that, with a photo of each member. */
  const suspendedEvent = async (state: Partial<Prisma.EventUncheckedCreateInput> = {}) => {
    const eventId = await createEvent(a, {
      creatorId: hostId,
      galleryOpensAt: daysFromNow(-10),
      galleryClosesAt: daysFromNow(-1),
      suspendedAt: daysFromNow(-4),
      ...state,
    });
    eventIds.push(eventId);
    await addMember(a, eventId, hostId, AccessLevel.ORGANIZER);
    await addMember(a, eventId, guestId, AccessLevel.PARTICIPANT);
    await createPhoto(a, eventId, hostId);
    await createPhoto(a, eventId, guestId);
    return eventId;
  };

  beforeAll(() => Promise.all([a.$connect(), b.$connect()]));
  beforeEach(async () => {
    ({ id: moderatorId } = await createModerator(a, SUB_PREFIX));
    hostId = await createUser(a, SUB_PREFIX);
    guestId = await createUser(a, SUB_PREFIX);
  });
  afterEach(async () => {
    await a.gallerySummary.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanUp(a, eventIds.splice(0), SUB_PREFIX);
  });
  afterAll(() => Promise.all([a.$disconnect(), b.$disconnect()]));

  it("opens a gallery that closed meanwhile again, with its photos", async () => {
    const eventId = await suspendedEvent();
    await closeDueGalleries();
    expect(await eventOf(eventId)).toMatchObject({ galleryClosedAt: expect.any(Date) as Date });

    await restore(eventId);

    const event = await a.event.findUniqueOrThrow({
      where: { id: eventId },
      include: eventForPhotoVisibilityInclude(guestId),
    });
    expect(event).toMatchObject({ suspendedAt: null, galleryClosedAt: null, galleryEmptiedAt: null });
    // Four days suspended, and a moment: five days on from yesterday.
    expect(event.galleryClosesAt!.getTime() - daysFromNow(4).getTime()).toBeLessThan(HOUR_MS);
    expect(await stateOf(eventId)).toBe(GALLERY_STATES.OPEN);
    expect(await new PhotoVisibilityService(a as never).countVisibleTo(guestId, [event])).toEqual(
      new Map([[eventId, 2]]),
    );

    await closeDueGalleries();
    expect(await photosLeft(eventId)).toBe(2);
  });

  it("moves the date of one that is still open", async () => {
    const galleryClosesAt = daysFromNow(3);
    const eventId = await suspendedEvent({ galleryClosesAt, suspendedAt: daysFromNow(-1.5) });

    await restore(eventId);

    expect((await eventOf(eventId)).galleryClosesAt).toEqual(new Date(galleryClosesAt.getTime() + 2 * DAY_MS));
  });

  it("forgets that an empty one was emptied, so the photos it gets now are removed at its close", async () => {
    const eventId = await suspendedEvent();
    await a.photo.deleteMany({ where: { eventId } });
    await closeDueGalleries();
    await closeDueGalleries(daysFromNow(2));
    expect((await eventOf(eventId)).galleryEmptiedAt).not.toBeNull();

    await restore(eventId);
    // Still marked, the sweep would pass over a photo its close had to keep for a while.
    expect((await eventOf(eventId)).galleryEmptiedAt).toBeNull();
    await createPhoto(a, eventId, guestId);
    await closeDueGalleries(daysFromNow(30));

    expect(await photosLeft(eventId)).toBe(0);
  });

  it.each<[string, () => Partial<Prisma.EventUncheckedCreateInput>]>([
    ["had closed before the suspension", () => ({ galleryClosesAt: daysFromNow(-5) })],
    ["an organizer had closed before it", () => ({ galleryClosesAt: daysFromNow(-5), deactivatedAt: daysFromNow(-5) })],
    ["an organizer closed during it", () => ({ galleryClosesAt: daysFromNow(-2), deactivatedAt: daysFromNow(-2) })],
  ])("keeps a gallery closed that %s, and empties it", async (_, state) => {
    const eventId = await suspendedEvent(state());
    await closeDueGalleries();
    const [before, summary] = [await eventOf(eventId), await summaryOf(eventId)];
    expect(await photosLeft(eventId)).toBe(2);

    await restore(eventId);

    expect(await eventOf(eventId)).toMatchObject({
      suspendedAt: null,
      galleryClosesAt: before.galleryClosesAt,
      galleryClosedAt: before.galleryClosedAt,
    });
    expect(await summaryOf(eventId)).toEqual(summary);
    await closeDueGalleries();
    expect(await photosLeft(eventId)).toBe(0);
  });

  it("keeps the dates of one that hasn't opened yet", async () => {
    const dates = { galleryOpensAt: daysFromNow(2), galleryClosesAt: daysFromNow(9) };
    const eventId = await suspendedEvent(dates);

    await restore(eventId);

    expect(await eventOf(eventId)).toMatchObject({ ...dates, suspendedAt: null });
  });

  it("changes no date when only a review ends", async () => {
    const eventId = await suspendedEvent({ suspendedAt: null, underReviewAt: daysFromNow(-4) });
    const { galleryClosesAt } = await eventOf(eventId);

    await restore(eventId);

    expect(await eventOf(eventId)).toMatchObject({ underReviewAt: null, galleryClosesAt });
  });

  it("gives days back once per suspension", async () => {
    const eventId = await suspendedEvent({ galleryClosesAt: daysFromNow(3), suspendedAt: daysFromNow(-1.5) });
    await restore(eventId);
    const first = (await eventOf(eventId)).galleryClosesAt!;

    // Restoring again gives nothing more.
    await restore(eventId);
    expect((await eventOf(eventId)).galleryClosesAt).toEqual(first);

    // A second suspension is counted from its own start, on top of the new date.
    await a.event.update({ where: { id: eventId }, data: { suspendedAt: daysFromNow(-0.5) } });
    await restore(eventId);
    expect((await eventOf(eventId)).galleryClosesAt).toEqual(new Date(first.getTime() + DAY_MS));
  });

  it("covers an event suspended with its organizer's account, until the event itself is restored", async () => {
    const eventId = await suspendedEvent({ suspendedAt: null, galleryClosesAt: daysFromNow(3) });
    await enforcementOn(a).suspendUser(hostId, moderatorId);
    const suspendedAt = daysFromNow(-4);
    await a.event.update({
      where: { id: eventId, suspendedAt: { not: null } },
      data: { suspendedAt, galleryClosesAt: daysFromNow(-1) },
    });

    await enforcementOn(a).unsuspendUser(hostId, moderatorId, await accountAsShown(b, hostId));
    expect(await stateOf(eventId)).toBe(GALLERY_STATES.CLOSED);
    await restore(eventId);

    expect(await stateOf(eventId)).toBe(GALLERY_STATES.OPEN);
  });

  it.each<[string, () => Partial<Prisma.EventUncheckedCreateInput>, number]>([
    ["none once its gallery is open again", () => ({}), 0],
    ["the photo when its gallery stays closed", () => ({ galleryClosesAt: daysFromNow(-5) }), 1],
  ])("warns that dismissing a report on a photo deletes %s", async (_, state, deleted) => {
    const eventId = await suspendedEvent(state());
    const photo = await a.photo.findFirstOrThrow({ where: { eventId, addedById: hostId } });
    const report = await a.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        reporterId: guestId,
        reportedUserId: hostId,
        photoId: photo.id,
        targetType: ReportTargetType.PHOTO,
        queue: ReportQueue.PLATFORM,
        reason: ReportReason.OTHER,
      },
      include: { evidence: true },
    });
    const unused = {} as never;
    const reports = new ReportsService(
      a as never,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      quietLogger() as never,
    );
    await closeDueGalleries();
    expect(await reports.lossIfDismissed(report, moderatorId)).toEqual({ photos: 0, event: false });

    await restore(eventId);
    await closeDueGalleries();

    expect(await reports.lossIfDismissed(report, moderatorId)).toEqual({ photos: deleted, event: false });
    // And that is what goes.
    const before = await photosLeft(eventId);
    await a.report.delete({ where: { id: report.id } });
    await closeDueGalleries();
    expect(before - (await photosLeft(eventId))).toBe(deleted);
  });

  it("opens again although the organizer has as many open events as the plan allows", async () => {
    const eventId = await suspendedEvent();
    const { maxActiveEvents } = await new EventPlanService(a as never).accountLimitsFor(hostId);
    for (let count = 0; count < maxActiveEvents!; count++) {
      eventIds.push(await createEvent(a, { creatorId: hostId, galleryClosesAt: daysFromNow(3) }));
    }

    expect(await outcomeOf(restore(eventId))).toBe("succeeded");

    const plans = new EventPlanService(a as never);
    expect((await plans.accountUsageFor(hostId)).activeEvents).toBe(maxActiveEvents! + 1);
    // It only keeps them from starting another.
    expect(await outcomeOf(a.$transaction((tx) => plans.assertCanCreateEvent(tx, hostId)))).toBe(
      "ACTIVE_EVENT_LIMIT_REACHED",
    );
  });

  it("tells staff the new closing date before and after", async () => {
    const eventId = await suspendedEvent();
    const lookup = new EventLookupService(a as never, new EventPlanService(a as never), quietLogger() as never);

    const before = await lookup.open(moderatorId, eventId);
    expect(before.galleryState).toBe(GALLERY_STATES.CLOSED);
    expect(before.galleryClosesAtOnceRestored!.getTime()).toBeGreaterThan(Date.now());
    await restore(eventId);

    expect(await lookup.open(moderatorId, eventId)).toMatchObject({
      galleryState: GALLERY_STATES.OPEN,
      galleryClosesAt: before.galleryClosesAtOnceRestored,
      galleryClosesAtOnceRestored: null,
    });
    expect(await a.adminAuditEntry.findFirst({ where: { eventId, action: "EVENT_RESTORED" } })).toMatchObject({
      details: { galleryClosesAt: before.galleryClosesAtOnceRestored!.toISOString() },
    });
  });

  describe("next to the close job", () => {
    it("keeps the photos when the event is restored right after its gallery is marked closed", async () => {
      const eventId = await suspendedEvent();
      const plans = new EventPlanService(a as never);
      const plan = await plans.planFor((await eventOf(eventId)).planId);
      // The job looks the plan up once the close is saved, right before it turns to the photos.
      jest.spyOn(plans, "planFor").mockImplementation(async () => {
        await restore(eventId, b);
        return plan;
      });

      expect(await closeJobOn(a, plans).closeDueGalleries(new Date())).toMatchObject({ closed: 1, failed: 0 });

      expect(await stateOf(eventId)).toBe(GALLERY_STATES.OPEN);
      expect(await photosLeft(eventId)).toBe(2);
      expect(await summaryOf(eventId)).toBeNull();
    });

    it("ends with an open gallery and its photos when both start at once", async () => {
      const eventId = await suspendedEvent();

      const [closed, restored] = await Promise.all([
        outcomeOf(closeJobOn(b).closeDueGalleries(new Date())),
        outcomeOf(restore(eventId)),
      ]);
      await closeDueGalleries();

      expect([closed, restored]).toEqual(["succeeded", "succeeded"]);
      expect(await eventOf(eventId)).toMatchObject({ suspendedAt: null, galleryClosedAt: null });
      expect(await stateOf(eventId)).toBe(GALLERY_STATES.OPEN);
      expect(await photosLeft(eventId)).toBe(2);
      expect(await summaryOf(eventId)).toBeNull();
    });
  });

  describe("in the numbers", () => {
    const dayOf = (at: Date) => new Date(`${reportingDay(at)}T00:00:00.000Z`);
    const totalsOf = (at: Date) => a.dailyTotals.findUniqueOrThrow({ where: { day: dayOf(at) } });
    const totals = new DailyTotalsService(a as never);

    beforeEach(() => a.dailyTotals.deleteMany());
    afterEach(() => a.dailyTotals.deleteMany());

    it("counts one gallery and each photo once, on the day it really closes", async () => {
      const eventId = await suspendedEvent();
      const closedOn = daysFromNow(-1);
      await a.photo.updateMany({ where: { eventId }, data: { createdAt: closedOn } });
      await closeDueGalleries();
      expect(await summaryOf(eventId)).toMatchObject({ photos: 2 });
      await totals.writeMissingDays(new Date());
      const counted = await totalsOf(closedOn);

      await restore(eventId);

      expect(await totalsOf(closedOn)).toEqual({ ...counted, galleriesClosed: counted.galleriesClosed - 1 });
      expect(await summaryOf(eventId)).toBeNull();

      await createPhoto(a, eventId, guestId);
      const closesAt = (await eventOf(eventId)).galleryClosesAt!;
      await closeDueGalleries(new Date(closesAt.getTime() + HOUR_MS));

      expect(await summaryOf(eventId)).toMatchObject({ photos: 3, closedAt: closesAt });
      const days = await a.galleryPhotoDay.findMany({ where: { gallery: { eventId } } });
      expect(days.reduce((sum, { photos }) => sum + photos, 0)).toBe(3);
    });

    /** How many galleries closed yesterday, without the ones the test is about to close. */
    const closedYesterday = async () => {
      await totals.writeMissingDays(new Date());
      const { galleriesClosed } = await totalsOf(daysFromNow(-1));
      await a.dailyTotals.deleteMany();
      return galleriesClosed;
    };

    it("leaves nothing to take off a day that isn't counted yet", async () => {
      const others = await closedYesterday();
      const eventId = await suspendedEvent();
      await closeDueGalleries();

      await restore(eventId);
      await totals.writeMissingDays(new Date());

      expect(await totalsOf(daysFromNow(-1))).toMatchObject({ galleriesClosed: others });
    });

    it("waits for a night that is being counted, and corrects it then", async () => {
      const others = await closedYesterday();
      const eventId = await suspendedEvent();
      await closeDueGalleries();
      let restored: Promise<unknown> | undefined;
      // The night has its numbers and hasn't saved them yet.
      const slow = changedAfter(a, "DailyTotals", "updateMany", async () => {
        restored = outcomeOf(restore(eventId, b));
        await new Promise((resolve) => setTimeout(resolve, 200));
      });

      await new DailyTotalsService(slow as never).writeMissingDays(new Date());

      expect(await restored).toBe("succeeded");
      expect(await totalsOf(daysFromNow(-1))).toMatchObject({ galleriesClosed: others });
    });
  });

  describe("and the closing reminder", () => {
    const reminders = new GalleryClosingReminderService(
      a as never,
      new NotificationsService(
        a as never,
        new NotificationPreferencesService(),
        { kick: jest.fn() } as never,
        { get: () => undefined } as never,
      ),
      quietLogger() as never,
    );
    /** How many say that it closes tomorrow, and how many that it closes today. */
    const remindersOf = (userId: string) =>
      Promise.all(
        ["1d", "today"].map((window) =>
          a.notification.count({
            where: { userId, type: "GALLERY_CLOSING", data: { path: ["window"], equals: window } },
          }),
        ),
      );

    /** Every quarter hour of the day before the gallery's last day, and of that last day. */
    const runUpTo = async (closesAt: Date) => {
      for (let at = closesAt.getTime() - 2 * DAY_MS; at < closesAt.getTime(); at += HOUR_MS) {
        await reminders.remindClosingGalleries(new Date(at));
      }
    };

    it("goes out again for the new date, once, to people who had it for the old one", async () => {
      await a.userDevice.createMany({
        data: [hostId, guestId].map((userId) => ({
          userId,
          token: `ExponentPushToken[${userId}]`,
          platform: DevicePlatform.IOS,
        })),
      });
      const galleryClosesAt = new Date(`${daysFromNow(2).toISOString().slice(0, 10)}T23:59:59.999Z`);
      const eventId = await suspendedEvent({ suspendedAt: null, galleryClosesAt, galleryWindowDays: 7 });
      await runUpTo(galleryClosesAt);
      expect(await remindersOf(guestId)).toEqual([1, 1]);

      await a.event.update({ where: { id: eventId }, data: { suspendedAt: daysFromNow(-1.5) } });
      await restore(eventId);
      const { galleryClosesAt: newDate } = await eventOf(eventId);
      expect(newDate).toEqual(new Date(galleryClosesAt.getTime() + 2 * DAY_MS));
      await runUpTo(newDate!);
      await runUpTo(newDate!);

      expect(await remindersOf(guestId)).toEqual([2, 2]);
      expect(await remindersOf(hostId)).toEqual([2, 2]);
    });
  });
});
