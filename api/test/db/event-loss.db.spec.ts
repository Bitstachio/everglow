/**
 * What a moderator is warned with before suspending or restoring an event, or
 * ending its review, against a real Postgres: each case makes the decision and runs the
 * jobs that delete photos, and holds the warning to what they really deleted.
 * Opt-in locally:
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
  ReportTargetType,
} from "generated/prisma/client";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { MemberlessEventPurgeService } from "src/moderation/evidence/memberless-event-purge.service";
import { EventDecision, eventLossAfter } from "src/moderation/platform/event-loss";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { GalleryCloseService } from "src/photos/gallery-close.service";
import { EventPlanService } from "src/plans/event-plan.service";
import {
  addMember,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  eventAsShown,
  newClient,
  quietLogger,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|eventloss|";
const HOUR_MS = 60 * 60 * 1000;

describeDbSuite("event loss")("photos lost to a decision on an event, against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const config = { getOrThrow: () => 100 };
  const purge = { purgeObjects: jest.fn(() => Promise.resolve({ requested: 0, deleted: 0, failed: 0 })) };
  const eventIds: string[] = [];
  const reportIds: string[] = [];
  let moderatorId: string;
  let otherModeratorId: string;
  let hostId: string;
  let guestId: string;

  const evidence = new EvidenceService(prisma as never, {} as never, config as never, logger as never, {} as never);
  const moderation = new PlatformModerationService(prisma as never, {} as never, evidence, logger as never);
  const enforcement = new PlatformEnforcementService(
    prisma as never,
    {} as never,
    evidence,
    purge as never,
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

  const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS);
  /** Closed by the job an hour ago. */
  const closed = () => ({ galleryClosesAt: hoursAgo(1), galleryClosedAt: hoursAgo(1) });
  const underReview = () => ({ underReviewAt: hoursAgo(2) });
  /** Since before the gallery closed, so a restore opens it again. */
  const suspendedWhileOpen = () => ({ suspendedAt: hoursAgo(2) });
  const suspendedOnceClosed = () => ({ suspendedAt: hoursAgo(0.5) });

  const newEvent = async (state: Partial<Prisma.EventUncheckedCreateInput>, { members = true, photos = 2 } = {}) => {
    const eventId = await createEvent(prisma, { galleryOpensAt: hoursAgo(48), ...state });
    eventIds.push(eventId);
    if (members) {
      await addMember(prisma, eventId, hostId, AccessLevel.ORGANIZER);
      await addMember(prisma, eventId, guestId, AccessLevel.PARTICIPANT);
    }
    for (let i = 0; i < photos; i++) await createPhoto(prisma, eventId, hostId);
    return eventId;
  };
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
  };
  const reportPhoto = async (eventId: string) => {
    const { id: photoId } = await prisma.photo.findFirstOrThrow({ where: { eventId } });
    await newReport(eventId, { targetType: ReportTargetType.PHOTO, photoId, reportedUserId: hostId });
  };

  const left = async (eventId: string) => ({
    photos: await prisma.photo.count({ where: { eventId } }),
    event: (await prisma.event.count({ where: { id: eventId } })) === 0,
  });
  const runJobs = async () => {
    await closeJob.closeDueGalleries();
    await evidenceJob.run();
  };
  const decide = async (eventId: string, decision: EventDecision) => {
    const shown = await eventAsShown(prisma, eventId, decision);
    if (decision === "RESTORE") await enforcement.restoreEvent(eventId, moderatorId, shown);
    else if (decision === "SUSPEND") await enforcement.suspendEvent(eventId, moderatorId, shown.loss);
    else await moderation.liftReview(eventId, moderatorId, shown);
  };

  /** The warning, checked against what the decision makes the jobs delete. */
  const checkedWarning = async (eventId: string, decision: EventDecision) => {
    const warned = await eventLossAfter(prisma, eventId, decision);
    // What goes without the decision isn't its doing.
    await runJobs();
    const before = await left(eventId);
    expect(await eventLossAfter(prisma, eventId, decision)).toEqual(warned);

    await decide(eventId, decision);
    await runJobs();
    const after = await left(eventId);
    expect({ photos: before.photos - after.photos, event: after.event }).toEqual(warned);
    return warned;
  };

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    // Another suite's leftover would count as a moderator who can act.
    expect(await prisma.user.count({ where: { platformRole: { not: null } } })).toBe(0);
    [moderatorId, otherModeratorId, hostId, guestId] = [
      await createUser(prisma, SUB_PREFIX),
      await createUser(prisma, SUB_PREFIX),
      await createUser(prisma, SUB_PREFIX),
      await createUser(prisma, SUB_PREFIX),
    ];
    await prisma.user.updateMany({
      where: { id: { in: [moderatorId, otherModeratorId] } },
      data: { platformRole: PlatformRole.MODERATOR },
    });
  });

  afterAll(async () => {
    // By id: a report outlives its event, and has lost its eventId then.
    await prisma.report.deleteMany({ where: { id: { in: reportIds } } });
    await cleanUp(prisma, eventIds, SUB_PREFIX);
    await prisma.$disconnect();
  });

  const DECISIONS: EventDecision[] = ["RESTORE", "END_REVIEW"];

  describe.each(DECISIONS)("%s, for an event under review", (decision) => {
    it("loses nothing while the gallery is open", async () => {
      expect(await checkedWarning(await newEvent(underReview()), decision)).toEqual({ photos: 0, event: false });
    });

    it("loses the photos no report of their own keeps, once the gallery has closed", async () => {
      const eventId = await newEvent({ ...closed(), ...underReview() }, { photos: 3 });
      await reportPhoto(eventId);

      expect(await checkedWarning(eventId, decision)).toEqual({ photos: 2, event: false });
    });

    it("loses them from the closing time on, before the job has got there", async () => {
      const eventId = await newEvent({ galleryClosesAt: new Date(Date.now() - 1000), ...underReview() });

      expect(await checkedWarning(eventId, decision)).toEqual({ photos: 2, event: false });
    });

    it("loses the event and every photo when nobody is in it, with its gallery still open", async () => {
      const eventId = await newEvent(underReview(), { members: false });

      expect(await checkedWarning(eventId, decision)).toEqual({ photos: 2, event: true });
    });

    it("loses the event when nobody is in it, without a photo too", async () => {
      const eventId = await newEvent(underReview(), { members: false, photos: 0 });

      expect(await checkedWarning(eventId, decision)).toEqual({ photos: 0, event: true });
    });

    it("keeps an event nobody is in while a photo report is open", async () => {
      const eventId = await newEvent(underReview(), { members: false });
      await reportPhoto(eventId);

      expect(await checkedWarning(eventId, decision)).toEqual({ photos: 0, event: false });
    });
  });

  describe("a report about the event itself", () => {
    it("keeps an event nobody is in when only its review ends", async () => {
      const eventId = await newEvent(underReview(), { members: false });
      await newReport(eventId);

      expect(await checkedWarning(eventId, "END_REVIEW")).toEqual({ photos: 0, event: false });
    });

    it("is dismissed by a restore, and keeps nothing then", async () => {
      const eventId = await newEvent(underReview(), { members: false });
      await newReport(eventId);

      expect(await checkedWarning(eventId, "RESTORE")).toEqual({ photos: 2, event: true });
    });

    it("keeps it after a restore too when it is about an intimate image", async () => {
      const eventId = await newEvent(underReview(), { members: false });
      await newReport(eventId, { reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE });

      expect(await checkedWarning(eventId, "RESTORE")).toEqual({ photos: 0, event: false });
    });
  });

  // It is about whoever organized the event when it was filed. A restore leaves one about a moderator open.
  describe("a report about an event that a moderator organized", () => {
    const aboutModerator = () => ({ formerOrganizers: { create: { userId: otherModeratorId } } });

    it("keeps the photos of a closed gallery after a restore, with the review", async () => {
      const eventId = await newEvent({ ...closed(), ...suspendedOnceClosed(), ...underReview() });
      await newReport(eventId, aboutModerator());

      expect(await checkedWarning(eventId, "RESTORE")).toEqual({ photos: 0, event: false });
    });

    it("keeps an event nobody is in after a restore", async () => {
      const eventId = await newEvent({ ...suspendedWhileOpen(), ...underReview() }, { members: false });
      await newReport(eventId, aboutModerator());
      await newReport(eventId, { reporterId: hostId });

      expect(await checkedWarning(eventId, "RESTORE")).toEqual({ photos: 0, event: false });
    });

    it("keeps an event nobody is in after a suspension", async () => {
      const eventId = await newEvent({}, { members: false });
      await newReport(eventId, aboutModerator());
      await newReport(eventId, { reporterId: hostId });

      expect(await checkedWarning(eventId, "SUSPEND")).toEqual({ photos: 0, event: false });
    });

    it("keeps the event alone when it was never under review: only its photos go", async () => {
      const eventId = await newEvent({ ...closed(), ...suspendedOnceClosed() }, { members: false });
      await newReport(eventId, aboutModerator());

      expect(await checkedWarning(eventId, "RESTORE")).toEqual({ photos: 2, event: false });
    });
  });

  // A restore leaves these open too, whomever they are about.
  describe.each([ReportReason.CHILD_SAFETY, ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE])("a %s report", (reason) => {
    it("keeps the photos of a closed gallery after a restore, with the review", async () => {
      const eventId = await newEvent({ ...closed(), ...suspendedOnceClosed(), ...underReview() });
      await newReport(eventId, { reason });

      expect(await checkedWarning(eventId, "RESTORE")).toEqual({ photos: 0, event: false });
    });

    it("keeps an event nobody is in after a restore", async () => {
      const eventId = await newEvent(underReview(), { members: false });
      await newReport(eventId, { reason });
      await newReport(eventId, { reporterId: hostId });

      expect(await checkedWarning(eventId, "RESTORE")).toEqual({ photos: 0, event: false });
    });

    it("keeps an event nobody is in after a suspension", async () => {
      const eventId = await newEvent({}, { members: false });
      await newReport(eventId, { reason });
      await newReport(eventId, { reporterId: hostId });

      expect(await checkedWarning(eventId, "SUSPEND")).toEqual({ photos: 0, event: false });
    });
  });

  describe("suspending an event", () => {
    it("loses the event when the report it settles was all that kept it", async () => {
      const eventId = await newEvent({}, { members: false });
      await newReport(eventId);

      expect(await checkedWarning(eventId, "SUSPEND")).toEqual({ photos: 2, event: true });
    });

    it("loses the event after its gallery closed too, but counts no photo that was going anyway", async () => {
      const eventId = await newEvent(closed(), { members: false });
      await newReport(eventId);

      expect(await checkedWarning(eventId, "SUSPEND")).toEqual({ photos: 0, event: true });
    });

    it.each([
      ["someone is in it", {}, { members: true }, {}],
      ["its review goes on", underReview(), { members: false }, {}],
      ["the report is about an intimate image", {}, { members: false }, { reason: "NON_CONSENSUAL_INTIMATE_IMAGE" }],
      ["it is suspended already", suspendedWhileOpen(), { members: false }, {}],
    ] as const)("loses nothing when %s", async (_, state, content, report) => {
      const eventId = await newEvent(state, content);
      await newReport(eventId, report);

      expect(await checkedWarning(eventId, "SUSPEND")).toEqual({ photos: 0, event: false });
    });

    it("loses nothing while a photo report is open", async () => {
      const eventId = await newEvent({}, { members: false });
      await newReport(eventId);
      await reportPhoto(eventId);

      expect(await checkedWarning(eventId, "SUSPEND")).toEqual({ photos: 0, event: false });
    });
  });

  describe("a suspended event", () => {
    it("loses nothing when a restore opens its gallery again", async () => {
      const eventId = await newEvent({ ...closed(), ...suspendedWhileOpen(), ...underReview() });

      expect(await checkedWarning(eventId, "RESTORE")).toEqual({ photos: 0, event: false });
      const { galleryClosesAt } = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
      expect(galleryClosesAt!.getTime()).toBeGreaterThan(Date.now());
    });

    it("loses its photos to a restore when its gallery had closed before", async () => {
      const eventId = await newEvent({ ...closed(), ...suspendedOnceClosed() });

      expect(await checkedWarning(eventId, "RESTORE")).toEqual({ photos: 2, event: false });
    });

    it("loses nothing when only its review ends: the suspension keeps the photos", async () => {
      const eventId = await newEvent({ ...closed(), ...suspendedOnceClosed(), ...underReview() });

      expect(await checkedWarning(eventId, "END_REVIEW")).toEqual({ photos: 0, event: false });
    });

    it("isn't kept by its suspension when nobody is in it", async () => {
      const eventId = await newEvent({ ...suspendedWhileOpen(), ...underReview() }, { members: false });

      expect(await checkedWarning(eventId, "END_REVIEW")).toEqual({ photos: 2, event: true });
    });
  });
});
