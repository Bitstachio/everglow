/**
 * The gallery close job against a real Postgres: the "photos no OPEN report
 * needs" filter and the rule for events the platform holds, which the unit
 * suite only checks as written. S3 is a stub. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * The job closes every due gallery in the database, so assertions only look at
 * this suite's events.
 */
import {
  AccessLevel,
  PhotoStatus,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { GalleryCloseService } from "src/photos/gallery-close.service";
import { EventPlanService } from "src/plans/event-plan.service";
import {
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|gallery-close|";
const HOUR_MS = 60 * 60 * 1000;

const describeDb = describeDbSuite("gallery close");

describeDb("gallery close against Postgres", () => {
  const a = newClient();
  const b = newClient();
  const eventIds: string[] = [];
  let uploaderId: string;
  let reporterId: string;
  let purge: { purgeObjects: jest.Mock };
  let service: GalleryCloseService;

  /** A gallery that opened two days ago and closed an hour ago, with both users as members. */
  const closedGallery = async (state: Parameters<typeof createEvent>[1] = {}) => {
    const eventId = await createEvent(a, {
      galleryOpensAt: new Date(Date.now() - 48 * HOUR_MS),
      galleryClosesAt: new Date(Date.now() - HOUR_MS),
      ...state,
    });
    eventIds.push(eventId);
    await addMember(a, eventId, uploaderId, AccessLevel.PARTICIPANT);
    await addMember(a, eventId, reporterId, AccessLevel.ORGANIZER);
    return eventId;
  };

  const report = (eventId: string, photoId: string, status: ReportStatus) =>
    a.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        reporterId,
        targetType: ReportTargetType.PHOTO,
        photoId,
        reportedUserId: uploaderId,
        reason: ReportReason.SPAM,
        status,
        ...(status === ReportStatus.OPEN ? {} : { resolvedAt: new Date() }),
      },
    });

  const photosLeft = async (eventId: string) =>
    (await a.photo.findMany({ where: { eventId }, select: { id: true } })).map((photo) => photo.id).sort();

  beforeAll(async () => {
    uploaderId = await createUser(a, SUB_PREFIX);
    reporterId = await createUser(a, SUB_PREFIX);
  });

  beforeEach(() => {
    purge = { purgeObjects: jest.fn(() => Promise.resolve({ requested: 0, deleted: 0, failed: 0 })) };
    service = new GalleryCloseService(
      a as never,
      purge as never,
      new EventPlanService(a as never),
      { getOrThrow: () => 100 } as never,
      quietLogger() as never,
    );
  });

  afterAll(async () => {
    await cleanUp(a, eventIds, SUB_PREFIX);
    await Promise.all([a.$disconnect(), b.$disconnect()]);
  });

  it("keeps a photo with an OPEN report and removes PENDING and READY photos without one, against real SQL", async () => {
    const eventId = await closedGallery();
    const reported = await createPhoto(a, eventId, uploaderId);
    const unreported = await createPhoto(a, eventId, uploaderId);
    const pending = await createPhoto(a, eventId, uploaderId, { status: PhotoStatus.PENDING });
    const dismissed = await createPhoto(a, eventId, uploaderId);
    const openReport = await report(eventId, reported, ReportStatus.OPEN);
    await report(eventId, dismissed, ReportStatus.DISMISSED);

    await service.closeDueGalleries(new Date());

    expect(await photosLeft(eventId)).toEqual([reported]);
    const event = await a.event.findUniqueOrThrow({ where: { id: eventId } });
    expect(event.galleryClosedAt).not.toBeNull();
    // Nobody in the event can see the kept photo now, so its report moved to the platform.
    expect(await a.report.findUniqueOrThrow({ where: { id: openReport.id } })).toMatchObject({
      status: ReportStatus.OPEN,
      queue: ReportQueue.PLATFORM,
      escalationReasons: ["GALLERY_CLOSED"],
    });
    const purgedKeys = purge.purgeObjects.mock.calls.flatMap(([keys]: [string[]]) => keys);
    for (const id of [unreported, pending, dismissed]) {
      expect(purgedKeys.some((key) => key.endsWith(id))).toBe(true);
    }
    expect(purgedKeys.some((key) => key.endsWith(reported))).toBe(false);
  });

  it.each<[string, { underReviewAt?: Date; suspendedAt?: Date }]>([
    ["under review", { underReviewAt: new Date(Date.now() - 2 * HOUR_MS) }],
    ["suspended", { suspendedAt: new Date(Date.now() - 2 * HOUR_MS) }],
  ])("removes nothing from a gallery of an event that is %s, until the platform lets go", async (_, state) => {
    const eventId = await closedGallery(state);
    const photos = [
      await createPhoto(a, eventId, uploaderId),
      await createPhoto(a, eventId, uploaderId, { status: PhotoStatus.PENDING }),
    ].sort();

    // The close pass marks the gallery closed but keeps every photo.
    await service.closeDueGalleries(new Date());
    expect((await a.event.findUniqueOrThrow({ where: { id: eventId } })).galleryClosedAt).not.toBeNull();
    expect(await photosLeft(eventId)).toEqual(photos);

    // A later run's sweep leaves it alone meanwhile.
    await service.closeDueGalleries(new Date());
    expect(await photosLeft(eventId)).toEqual(photos);

    await a.event.update({ where: { id: eventId }, data: { underReviewAt: null, suspendedAt: null } });
    await service.closeDueGalleries(new Date());
    expect(await photosLeft(eventId)).toEqual([]);
  });

  describe("once a gallery is emptied", () => {
    const run = (hoursFromNow = 0) => service.closeDueGalleries(new Date(Date.now() + hoursFromNow * HOUR_MS));
    const emptiedAt = async (eventId: string) =>
      (await a.event.findUniqueOrThrow({ where: { id: eventId } })).galleryEmptiedAt;

    it("marks it at the next run, not the one that closes it: an upload may still be landing", async () => {
      const eventId = await closedGallery();
      await createPhoto(a, eventId, uploaderId);

      await run();
      expect(await photosLeft(eventId)).toEqual([]);
      expect(await emptiedAt(eventId)).toBeNull();

      // A slot reserved just before the close, whose transaction commits after it.
      await createPhoto(a, eventId, uploaderId, { status: PhotoStatus.PENDING });
      await run(1);
      expect(await photosLeft(eventId)).toEqual([]);
      expect(await emptiedAt(eventId)).not.toBeNull();
    });

    it("keeps a suspended event's photos through a review of it that ends", async () => {
      const eventId = await closedGallery({ suspendedAt: new Date(), underReviewAt: new Date() });
      const photo = await createPhoto(a, eventId, uploaderId);

      await a.event.update({ where: { id: eventId }, data: { underReviewAt: null } });
      await run();

      expect(await photosLeft(eventId)).toEqual([photo]);
    });

    it.each<[string, { underReviewAt?: Date; suspendedAt?: Date }]>([
      ["a reported photo", {}],
      ["the photos of an event under review", { underReviewAt: new Date() }],
      ["the photos of a suspended event", { suspendedAt: new Date() }],
    ])("comes back for %s until nothing holds it", async (held, state) => {
      const eventId = await closedGallery(state);
      const kept = await createPhoto(a, eventId, uploaderId);
      const { id } = await report(
        eventId,
        kept,
        held === "a reported photo" ? ReportStatus.OPEN : ReportStatus.DISMISSED,
      );
      for (const hour of [0, 1, 24, 24 * 60]) {
        await run(hour);
        expect(await photosLeft(eventId)).toEqual([kept]);
        expect(await emptiedAt(eventId)).toBeNull();
      }

      await a.report.update({ where: { id }, data: { status: ReportStatus.DISMISSED, resolvedAt: new Date() } });
      await a.event.update({ where: { id: eventId }, data: { underReviewAt: null, suspendedAt: null } });
      await run(24 * 60 + 1);

      expect(await photosLeft(eventId)).toEqual([]);
      expect(await emptiedAt(eventId)).not.toBeNull();
    });

    it("marks galleries closed before the mark existed, and only those that are closed and empty", async () => {
      const closedLongAgo = { galleryClosedAt: new Date(Date.now() - 2000 * HOUR_MS) };
      const empty = await closedGallery(closedLongAgo);
      const withPhoto = await closedGallery(closedLongAgo);
      const kept = await createPhoto(a, withPhoto, uploaderId);
      await report(withPhoto, kept, ReportStatus.OPEN);
      const open = await closedGallery({ galleryClosesAt: new Date(Date.now() + HOUR_MS) });

      await run();

      expect(await emptiedAt(empty)).not.toBeNull();
      expect(await emptiedAt(withPhoto)).toBeNull();
      expect(await emptiedAt(open)).toBeNull();
    });
  });

  describe("while something else happens in the event", () => {
    const serviceOn = (prisma: unknown) =>
      new GalleryCloseService(
        prisma as never,
        purge as never,
        new EventPlanService(a as never),
        { getOrThrow: () => 100 } as never,
        quietLogger() as never,
      );
    /** The job, with `change` made right after it picked the photos to remove. */
    const closeWith = (change: () => Promise<unknown>) =>
      serviceOn(changedAfter(a, "Photo", "findMany", change)).closeDueGalleries(new Date());

    it("keeps a photo that is reported just before its row goes", async () => {
      const eventId = await closedGallery();
      const reported = await createPhoto(a, eventId, uploaderId);
      await createPhoto(a, eventId, uploaderId);

      await closeWith(() => report(eventId, reported, ReportStatus.OPEN));

      expect(await photosLeft(eventId)).toEqual([reported]);
      expect(await a.report.count({ where: { eventId, photoId: reported, status: ReportStatus.OPEN } })).toBe(1);
    });

    it.each<[string, { underReviewAt?: Date; suspendedAt?: Date }]>([
      ["put under review", { underReviewAt: new Date() }],
      ["suspended", { suspendedAt: new Date() }],
    ])("keeps every photo of an event that is %s just before they go", async (_, data) => {
      const eventId = await closedGallery();
      const photo = await createPhoto(a, eventId, uploaderId);

      await closeWith(() => b.event.update({ where: { id: eventId }, data }));

      expect(await photosLeft(eventId)).toEqual([photo]);
    });
  });
});
