/**
 * The number a moderator is warned with before a DISMISS, against a real
 * Postgres: each case dismisses the report and runs the jobs that delete
 * photos, and holds the number to what they really deleted. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * holding no moderators. The jobs look at every event in the database, so
 * assertions only look at this suite's. S3 and the logger are stubs.
 */
import {
  AccessLevel,
  PlatformRole,
  Prisma,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { MemberlessEventPurgeService } from "src/moderation/evidence/memberless-event-purge.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { ReportsService } from "src/moderation/reports.service";
import { GalleryCloseService } from "src/photos/gallery-close.service";
import { EventPlanService } from "src/plans/event-plan.service";
import {
  addMember,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  quietLogger,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|lostphotos|";
const HOUR_MS = 60 * 60 * 1000;

describeDbSuite("photos lost to a dismissal")("photos lost to a dismissal, against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const config = { getOrThrow: () => 100 };
  const purge = { purgeObjects: jest.fn(() => Promise.resolve({ requested: 0, deleted: 0, failed: 0 })) };
  const eventIds: string[] = [];
  const reportIds: string[] = [];
  let moderatorId: string;
  let hostId: string;
  let guestId: string;

  const evidence = new EvidenceService(prisma as never, {} as never, config as never, logger as never, {} as never);
  const reports = new ReportsService(
    prisma as never,
    new AbilityFactory(prisma as never),
    new PhotoVisibilityService(prisma as never),
    {} as never,
    purge as never,
    evidence,
    { notify: jest.fn().mockResolvedValue(0), kick: jest.fn() } as never,
    config as never,
    logger as never,
  );
  const closeJob = new GalleryCloseService(
    prisma as never,
    purge as never,
    new EventPlanService(prisma as never),
    config as never,
    logger as never,
  );
  const evidenceJob = new MemberlessEventPurgeService(
    prisma as never,
    purge as never,
    config as never,
    logger as never,
  );

  const newEvent = async (state: Partial<Prisma.EventUncheckedCreateInput> = {}, members = true) => {
    const eventId = await createEvent(prisma, { galleryOpensAt: new Date(Date.now() - 48 * HOUR_MS), ...state });
    eventIds.push(eventId);
    if (members) {
      await addMember(prisma, eventId, hostId, AccessLevel.ORGANIZER);
      await addMember(prisma, eventId, guestId, AccessLevel.PARTICIPANT);
    }
    return eventId;
  };
  const anHourAgo = () => new Date(Date.now() - HOUR_MS);
  /** Closed by the job an hour ago. */
  const closed = () => ({ galleryClosesAt: anHourAgo(), galleryClosedAt: anHourAgo() });
  const underReview = () => ({ underReviewAt: anHourAgo() });
  const suspended = () => ({ suspendedAt: anHourAgo() });

  const newReport = async (eventId: string, data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        reporterId: guestId,
        targetType: ReportTargetType.EVENT,
        queue: ReportQueue.PLATFORM,
        reason: ReportReason.OTHER,
        ...data,
      },
    });
    reportIds.push(id);
    return id;
  };
  const onPhoto = (photoId: string) => ({ targetType: ReportTargetType.PHOTO, photoId, reportedUserId: hostId });
  const onHost = () => ({ targetType: ReportTargetType.MEMBER, reportedUserId: hostId });
  const newPhoto = (eventId: string) => createPhoto(prisma, eventId, hostId);

  const warningFor = async (reportId: string, callerId = moderatorId) =>
    reports.lossIfDismissed(
      await prisma.report.findUniqueOrThrow({ where: { id: reportId }, include: { evidence: true } }),
      callerId,
    );
  const runJobs = async () => {
    await closeJob.closeDueGalleries();
    await evidenceJob.run();
  };

  /** The warning, checked against what dismissing the report makes the jobs delete. */
  const checkedWarning = async (eventId: string, reportId: string) => {
    const warned = await warningFor(reportId);
    // What goes without the dismissal isn't its doing.
    await runJobs();
    const before = await prisma.photo.count({ where: { eventId } });
    expect(await warningFor(reportId)).toEqual(warned);

    await reports.resolveAsPlatform(reportId, moderatorId, "DISMISS");
    await runJobs();
    expect({
      photos: before - (await prisma.photo.count({ where: { eventId } })),
      event: (await prisma.event.count({ where: { id: eventId } })) === 0,
    }).toEqual(warned);
    return warned;
  };

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    // Another suite's leftover would count as a moderator who can act.
    expect(await prisma.user.count({ where: { platformRole: { not: null } } })).toBe(0);
    [moderatorId, hostId, guestId] = [
      await createUser(prisma, SUB_PREFIX),
      await createUser(prisma, SUB_PREFIX),
      await createUser(prisma, SUB_PREFIX),
    ];
    await prisma.user.update({ where: { id: moderatorId }, data: { platformRole: PlatformRole.MODERATOR } });
  });

  afterAll(async () => {
    // By id: a report outlives its event, and has lost its eventId then.
    await prisma.report.deleteMany({ where: { id: { in: reportIds } } });
    await cleanUp(prisma, eventIds, SUB_PREFIX);
    await prisma.$disconnect();
  });

  describe("the last report about an event under review", () => {
    it("counts every photo that no report of its own holds, once the gallery has closed", async () => {
      const eventId = await newEvent({ ...closed(), ...underReview() });
      const [reported] = [await newPhoto(eventId), await newPhoto(eventId), await newPhoto(eventId)];
      await newReport(eventId, onPhoto(reported));

      expect(await checkedWarning(eventId, await newReport(eventId))).toEqual({ photos: 2, event: false });
    });

    it("counts them from the close time on, before the job has got there", async () => {
      const eventId = await newEvent({ galleryClosesAt: new Date(Date.now() - 1000), ...underReview() });
      await newPhoto(eventId);

      expect(await checkedWarning(eventId, await newReport(eventId))).toEqual({ photos: 1, event: false });
    });

    it("counts none while the gallery is open", async () => {
      const eventId = await newEvent(underReview());
      await newPhoto(eventId);

      expect(await checkedWarning(eventId, await newReport(eventId))).toEqual({ photos: 0, event: false });
    });
  });

  it("counts none while another report about the event keeps the review up", async () => {
    const eventId = await newEvent({ ...closed(), ...underReview() });
    await newPhoto(eventId);
    await newReport(eventId, { reporterId: hostId });

    expect(await checkedWarning(eventId, await newReport(eventId))).toEqual({ photos: 0, event: false });
  });

  describe("a report about a photo of a closed gallery", () => {
    it("counts the photo, with every report on it that is dismissed too, and not those that go anyway", async () => {
      const eventId = await newEvent(closed());
      const [photoId] = [await newPhoto(eventId), await newPhoto(eventId)];
      const anotherGuestId = await createUser(prisma, SUB_PREFIX);
      await newReport(eventId, { ...onPhoto(photoId), reporterId: anotherGuestId, reason: ReportReason.SPAM });

      expect(await checkedWarning(eventId, await newReport(eventId, onPhoto(photoId)))).toEqual({
        photos: 1,
        event: false,
      });
    });

    it("counts none when a report on the same photo stays open", async () => {
      const eventId = await newEvent(closed());
      const photoId = await newPhoto(eventId);
      await newReport(eventId, {
        ...onPhoto(photoId),
        reporterId: moderatorId,
        reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
      });

      expect(await checkedWarning(eventId, await newReport(eventId, onPhoto(photoId)))).toEqual({
        photos: 0,
        event: false,
      });
    });

    it("counts none while the event is under review", async () => {
      const eventId = await newEvent({ ...closed(), ...underReview() });
      const photoId = await newPhoto(eventId);
      await newReport(eventId);

      expect(await checkedWarning(eventId, await newReport(eventId, onPhoto(photoId)))).toEqual({
        photos: 0,
        event: false,
      });
    });
  });

  describe("a suspended event whose gallery has closed", () => {
    it("counts none for a report on a photo: the suspension holds every photo", async () => {
      const eventId = await newEvent({ ...closed(), ...suspended() });
      const photoId = await newPhoto(eventId);
      await newPhoto(eventId);

      expect(await checkedWarning(eventId, await newReport(eventId, onPhoto(photoId)))).toEqual({
        photos: 0,
        event: false,
      });
      expect(await prisma.photo.count({ where: { eventId } })).toBe(2);
    });

    it("counts none for the last report that keeps a review up: the suspension outlives the review", async () => {
      const eventId = await newEvent({ ...closed(), ...underReview(), ...suspended() });
      await newPhoto(eventId);

      expect(await checkedWarning(eventId, await newReport(eventId))).toEqual({ photos: 0, event: false });
      expect(await prisma.photo.count({ where: { eventId } })).toBe(1);
      const { underReviewAt } = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
      expect(underReviewAt).toBeNull();
    });
  });

  it("counts none for a report about a member, which holds no photos", async () => {
    const eventId = await newEvent(closed());
    await newPhoto(eventId);

    expect(await checkedWarning(eventId, await newReport(eventId, onHost()))).toEqual({ photos: 0, event: false });
  });

  describe("an event with no members left", () => {
    it("counts every photo, and the event, when the report is the last thing that keeps the event", async () => {
      const eventId = await newEvent({}, false);
      await newPhoto(eventId);
      await newPhoto(eventId);

      expect(await checkedWarning(eventId, await newReport(eventId, onHost()))).toEqual({ photos: 2, event: true });
      expect(await prisma.event.count({ where: { id: eventId } })).toBe(0);
    });

    it("counts them in a suspended event too: a suspension doesn't keep an event nobody is in", async () => {
      const eventId = await newEvent({ ...closed(), ...suspended() }, false);
      await newPhoto(eventId);

      expect(await checkedWarning(eventId, await newReport(eventId, onHost()))).toEqual({ photos: 1, event: true });
    });

    it("says that the event goes when there is no photo to count", async () => {
      const eventId = await newEvent({}, false);

      expect(await checkedWarning(eventId, await newReport(eventId))).toEqual({ photos: 0, event: true });
    });

    it("counts none while another report keeps it", async () => {
      const eventId = await newEvent({}, false);
      await newPhoto(eventId);
      await newReport(eventId);

      expect(await checkedWarning(eventId, await newReport(eventId, onHost()))).toEqual({ photos: 0, event: false });
    });
  });

  it("says nothing about a closed report, nor about one that is about the caller", async () => {
    const eventId = await newEvent({ ...closed(), ...underReview() });
    await newPhoto(eventId);
    const reportId = await newReport(eventId);

    expect(await warningFor(reportId, hostId)).toBeNull();
    const dismissed = { status: ReportStatus.DISMISSED, resolvedAt: new Date() };
    await prisma.report.update({ where: { id: reportId }, data: dismissed });
    expect(await warningFor(reportId)).toBeNull();
  });
});
