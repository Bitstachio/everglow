/**
 * The numbers kept when a gallery ends, against a real Postgres: what they
 * count, that no photo goes without them, and that they outlive the event. S3
 * is a stub. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * The close job closes every due gallery in the database, so assertions only
 * look at this suite's events.
 */
import {
  AccessLevel,
  AccountDeletionPhotoPolicy,
  GallerySummary,
  PhotoStatus,
  Prisma,
  PrismaClient,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EventsService } from "src/events/events.service";
import { MemberlessEventPurgeService } from "src/moderation/evidence/memberless-event-purge.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { GalleryCloseService } from "src/photos/gallery-close.service";
import { EventPlanService } from "src/plans/event-plan.service";
import { AccountDeletionOutboxService } from "src/users/account-deletion-outbox.service";
import { AccountDeletionPrepService } from "src/users/account-deletion-prep.service";
import {
  addMember,
  cleanUp,
  createEvent,
  createModerator,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|gallery-summary|";
const HOUR_MS = 60 * 60 * 1000;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS);

describeDbSuite("gallery summary")("the summary of a gallery against Postgres", () => {
  const db = newClient();
  const eventIds: string[] = [];
  const summaryIds: string[] = [];
  let hostId: string;
  let guestId: string;

  const purge = { purgeObjects: jest.fn(() => Promise.resolve({ requested: 0, deleted: 0, failed: 0 })) };

  const closeJobOn = (prisma: unknown) =>
    new GalleryCloseService(
      prisma as never,
      purge as never,
      new EventPlanService(db as never),
      { getOrThrow: () => 100 } as never,
      quietLogger() as never,
    );
  const closeDueGalleries = (now = new Date()) => closeJobOn(db).closeDueGalleries(now);

  const events = new EventsService(
    db as never,
    new AbilityFactory(db as never),
    purge as never,
    {} as never,
    {} as never,
    new PhotoVisibilityService(db as never),
    { kick: jest.fn() } as never,
    { kick: jest.fn() } as never,
    quietLogger() as never,
  );

  /** An event with a host and a guest: two photos of 1024 bytes by the host, one by the guest, one still uploading. */
  const gallery = async (state: Partial<Prisma.EventUncheckedCreateInput> = {}) => {
    const eventId = await createEvent(db, {
      galleryOpensAt: hoursAgo(48),
      galleryClosesAt: hoursAgo(1),
      ...state,
    });
    eventIds.push(eventId);
    await addMember(db, eventId, hostId, AccessLevel.ORGANIZER);
    await addMember(db, eventId, guestId, AccessLevel.PARTICIPANT);
    await createPhoto(db, eventId, hostId);
    await createPhoto(db, eventId, hostId);
    await createPhoto(db, eventId, guestId);
    await createPhoto(db, eventId, guestId, { status: PhotoStatus.PENDING });
    return eventId;
  };
  const openGallery = () => gallery({ galleryClosesAt: new Date(Date.now() + 24 * HOUR_MS) });

  const summaryOf = async (eventId: string) => {
    const summary = await db.gallerySummary.findUnique({ where: { eventId } });
    if (summary) summaryIds.push(summary.id);
    return summary;
  };

  /** The summary `end` leaves of an event it deletes: the only new row, which names no event any more. */
  const leftBy = async (end: () => Promise<unknown>): Promise<GallerySummary> => {
    const before = await db.gallerySummary.findMany({ select: { id: true } });
    await end();
    const added = await db.gallerySummary.findMany({ where: { id: { notIn: before.map(({ id }) => id) } } });
    summaryIds.push(...added.map(({ id }) => id));
    expect(added).toHaveLength(1);
    expect(added[0].eventId).toBeNull();
    return added[0];
  };

  beforeEach(async () => {
    hostId = await createUser(db, SUB_PREFIX);
    guestId = await createUser(db, SUB_PREFIX);
  });

  afterEach(async () => {
    await cleanUp(db, eventIds.splice(0), SUB_PREFIX);
    await db.gallerySummary.deleteMany({ where: { id: { in: summaryIds.splice(0) } } });
  });

  afterAll(() => db.$disconnect());

  it("keeps what a gallery held when the job closed it", async () => {
    const bonusStorageBytes = 5n * 1024n ** 3n;
    const eventId = await gallery({ bonusStorageBytes });
    // Two photos of this size are more bytes than a 32-bit number holds.
    await db.photo.updateMany({ where: { eventId, addedById: hostId }, data: { sizeBytes: 2_000_000_000 } });
    const event = await db.event.findUniqueOrThrow({ where: { id: eventId } });

    await closeDueGalleries();

    expect(await db.photo.count({ where: { eventId } })).toBe(0);
    const limits = await new EventPlanService(db as never).limitsOf(event);
    expect(await summaryOf(eventId)).toMatchObject({
      planId: event.planId,
      openedAt: event.galleryOpensAt,
      closedAt: event.galleryClosesAt,
      deactivated: false,
      memberLimit: limits.memberLimit,
      storageLimitBytes: limits.storageLimitBytes,
      members: 2,
      organizers: 1,
      contributors: 2,
      photos: 3,
      bytes: 4_000_001_024n,
    });
  });

  it("says what a suspended event's gallery held when it closed, also after it is restored and emptied", async () => {
    const eventId = await gallery({ suspendedAt: new Date() });

    await closeDueGalleries();
    const atClose = await summaryOf(eventId);
    expect(atClose).toMatchObject({ members: 2, contributors: 2, photos: 3, bytes: 3072n });
    expect(await db.photo.count({ where: { eventId } })).toBe(4);

    await db.event.update({ where: { id: eventId }, data: { suspendedAt: null } });
    await closeDueGalleries();

    expect(await db.photo.count({ where: { eventId } })).toBe(0);
    expect(await summaryOf(eventId)).toEqual(atClose);
  });

  it("keeps how many photos were added on each day in Toronto", async () => {
    const eventId = await gallery();
    await db.photo.deleteMany({ where: { eventId } });
    // Either side of midnight in Toronto, five hours behind UTC, all on one UTC day.
    for (const createdAt of ["2026-01-10T04:59:59.999Z", "2026-01-10T05:00:00Z", "2026-01-10T23:00:00Z"]) {
      await createPhoto(db, eventId, guestId, { createdAt: new Date(createdAt) });
    }
    await createPhoto(db, eventId, guestId, {
      createdAt: new Date("2026-01-12T12:00:00Z"),
      status: PhotoStatus.PENDING,
    });

    await closeDueGalleries();

    const { id } = (await summaryOf(eventId))!;
    const days = await db.galleryPhotoDay.findMany({ where: { galleryId: id }, orderBy: { day: "asc" } });
    expect(days.map(({ day, photos }) => [day.toISOString().slice(0, 10), photos])).toEqual([
      ["2026-01-09", 1],
      ["2026-01-10", 2],
    ]);
  });

  it("counts an empty gallery as zero, and a photo whose uploader is gone toward no contributor", async () => {
    const empty = await gallery();
    await db.photo.deleteMany({ where: { eventId: empty } });
    const kept = await gallery();
    await db.photo.updateMany({ where: { eventId: kept, addedById: hostId }, data: { addedById: null } });

    await closeDueGalleries();

    expect(await summaryOf(empty)).toMatchObject({ members: 2, contributors: 0, photos: 0, bytes: 0n });
    expect(await summaryOf(kept)).toMatchObject({ contributors: 1, photos: 3 });
  });

  it("says when the host deactivated it, and that an upcoming one never opened", async () => {
    const open = await openGallery();
    const upcoming = await gallery({
      galleryOpensAt: new Date(Date.now() + 24 * HOUR_MS),
      galleryClosesAt: new Date(Date.now() + 48 * HOUR_MS),
    });
    for (const eventId of [open, upcoming]) await events.deactivate(eventId, hostId);
    const { galleryClosesAt } = await db.event.findUniqueOrThrow({ where: { id: open } });

    // The photos of the open one stay until the end of the next day.
    await closeDueGalleries();
    expect(await summaryOf(open)).toBeNull();
    await closeDueGalleries(galleryClosesAt!);

    expect(await summaryOf(open)).toMatchObject({ deactivated: true, photos: 3, closedAt: galleryClosesAt });
    expect(await summaryOf(upcoming)).toMatchObject({ deactivated: true, openedAt: null });
  });

  it("closes nothing when the summary can't be saved, and does both on the next run", async () => {
    const eventId = await gallery();
    const failing = db.$extends({
      query: {
        gallerySummary: {
          // Right after the row is written, in the same transaction.
          findUniqueOrThrow: () => Promise.reject(new Error("connection reset")),
        },
      },
    });

    expect((await closeJobOn(failing).closeDueGalleries(new Date())).failed).toBeGreaterThan(0);

    expect((await db.event.findUniqueOrThrow({ where: { id: eventId } })).galleryClosedAt).toBeNull();
    expect(await db.photo.count({ where: { eventId } })).toBe(4);
    expect(await summaryOf(eventId)).toBeNull();

    await closeDueGalleries();

    expect((await db.event.findUniqueOrThrow({ where: { id: eventId } })).galleryClosedAt).not.toBeNull();
    expect(await summaryOf(eventId)).toMatchObject({ photos: 3 });
  });

  it("writes one row when two instances close the same gallery at once", async () => {
    const eventId = await gallery();
    const other: PrismaClient = newClient();

    await Promise.all([closeDueGalleries(), closeJobOn(other).closeDueGalleries(new Date())]);
    await other.$disconnect();

    expect(await summaryOf(eventId)).toMatchObject({ photos: 3 });
  });

  describe("when the event is deleted", () => {
    it("outlives an event deleted after its gallery closed", async () => {
      const eventId = await gallery();
      await closeDueGalleries();
      const summary = await summaryOf(eventId);

      await events.delete(eventId, hostId);

      expect(await db.gallerySummary.findUniqueOrThrow({ where: { id: summary!.id } })).toEqual({
        ...summary,
        eventId: null,
      });
    });

    it("is saved for an event deactivated and deleted before the job ran", async () => {
      const eventId = await openGallery();
      await events.deactivate(eventId, hostId);
      // The day its photos stayed is over.
      await db.event.update({ where: { id: eventId }, data: { galleryClosesAt: new Date(Date.now() - 1000) } });

      expect(await leftBy(() => events.delete(eventId, hostId))).toMatchObject({
        deactivated: true,
        members: 2,
        photos: 3,
        bytes: 3072n,
      });
    });

    it("is saved for an open gallery the platform deletes, closed at that moment", async () => {
      const eventId = await openGallery();
      const enforcement = new PlatformEnforcementService(
        db as never,
        {} as never,
        { discardIntimateImageEvidence: jest.fn() } as never,
        purge as never,
        quietLogger() as never,
      );
      const { id: moderatorId } = await createModerator(db, SUB_PREFIX);
      const before = new Date();

      const summary = await leftBy(() => enforcement.deleteEvent(eventId, moderatorId));

      expect(summary).toMatchObject({ deactivated: false, members: 2, contributors: 2, photos: 3 });
      expect(summary.closedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(summary.closedAt.getTime()).toBeLessThanOrEqual(Date.now());
    });

    describe("with its last member's account", () => {
      const prep = new AccountDeletionPrepService(
        db as never,
        new AccountDeletionOutboxService(db as never, {} as never, {} as never, {} as never, quietLogger() as never),
        quietLogger() as never,
      );
      let eventId: string;

      beforeEach(async () => {
        eventId = await openGallery();
        await db.eventAccess.deleteMany({ where: { eventId, userId: guestId } });
      });

      it("is saved, with the photos the account had in it", async () => {
        const summary = await leftBy(() => prep.prepareRelatedData(hostId, AccountDeletionPhotoPolicy.DELETE));

        expect(summary).toMatchObject({ members: 1, organizers: 1, contributors: 2, photos: 3 });
      });

      it("is not saved by the preview of that deletion", async () => {
        const before = await db.gallerySummary.count();

        await prep.preview(hostId, AccountDeletionPhotoPolicy.DELETE);

        expect(await db.gallerySummary.count()).toBe(before);
      });
    });

    it("is saved for an event left without members, once the evidence job deletes it", async () => {
      const eventId = await openGallery();
      await db.eventAccess.deleteMany({ where: { eventId } });
      const memberless = new MemberlessEventPurgeService(
        db as never,
        purge as never,
        { getOrThrow: () => 100 } as never,
        quietLogger() as never,
      );

      expect(await leftBy(() => memberless.run())).toMatchObject({ members: 0, photos: 3 });
    });

    it("is not made up for a gallery that closed before summaries were kept", async () => {
      const eventId = await gallery({ galleryClosedAt: hoursAgo(1) });
      const before = await db.gallerySummary.count();

      await events.delete(eventId, hostId);

      expect(await db.gallerySummary.count()).toBe(before);
    });
  });
});
