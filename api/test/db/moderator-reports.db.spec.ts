/**
 * Only a verdict of its own closes a report about a moderator
 * (docs/moderation.md §3), against a real Postgres and an S3 that is a map in
 * memory: whatever else is decided, and whatever the report is for, it stays
 * OPEN and can still be closed. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * holding no moderators. It creates its own users and events and deletes them
 * afterwards. Push notifications and the logger are stubs.
 */
import { createHash, randomUUID } from "crypto";
import {
  AccessLevel,
  NotificationType,
  PlatformRole,
  Prisma,
  ReportActorRole,
  ReportClosedReason,
  ReportEscalation,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { MEMBER_PHOTOS } from "src/events/event-membership";
import { EventsService } from "src/events/events.service";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { isModeratorReport, withoutModeratorReports } from "src/moderation/moderator-reports";
import { findReportsAbout } from "src/moderation/own-case";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { PlatformReportMapper } from "src/moderation/platform/platform-report.mapper";
import { PlatformUpholdService } from "src/moderation/platform/platform-uphold.service";
import { closeReportsOnDeletedPhotos } from "src/moderation/report-closure";
import { ReportsService } from "src/moderation/reports.service";
import { GalleryCloseService } from "src/photos/gallery-close.service";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { EventPlanService } from "src/plans/event-plan.service";
import {
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  eventAsShown,
  newClient,
  outcomeOf,
  quietLogger,
  untilOneWaits,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|modreports|";
const HOUR_MS = 60 * 60 * 1000;
const { TARGET_IS_MODERATOR } = ReportEscalation;
const REASONS = Object.values(ReportReason);
const INTIMATE = ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE;

type ReportData = Partial<Prisma.ReportUncheckedCreateInput>;

const hashOf = (bytes: string) => createHash("sha256").update(bytes).digest("hex");

const fakeS3 = () => {
  const objects = new Map<string, string>();
  const read = (key: string) => objects.get(key) ?? "";
  return {
    objects,
    copyObject: (from: string, to: string) => {
      objects.set(to, read(from));
      return Promise.resolve({ sha256: hashOf(read(from)) });
    },
    headObject: (key: string) => Promise.resolve({ exists: objects.has(key) }),
    sha256OfObject: (key: string) => Promise.resolve(hashOf(read(key))),
    deleteObject: (key: string) => Promise.resolve(void objects.delete(key)),
    deleteObjects: (keys: string[]) => {
      keys.forEach((key) => objects.delete(key));
      return Promise.resolve({ deleted: keys, failed: [] });
    },
  };
};

describeDbSuite("moderator reports")("a report about a moderator next to other decisions, against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const config = { getOrThrow: () => 365 };
  const notifications = { notify: jest.fn().mockResolvedValue(1), kick: jest.fn() };
  const eventIds: string[] = [];
  let s3: ReturnType<typeof fakeS3>;
  let eventId: string;
  let deciderId: string;
  let hostId: string;
  /** Who is reported: a moderator, unless a case says otherwise. */
  let subjectId: string;

  const servicesOn = (client: unknown) => {
    const args = [client as never, s3 as never, config as never] as const;
    const copies = new IdenticalCopiesService(...args, undefined as never, logger as never);
    const evidence = new EvidenceService(...args, logger as never, copies);
    Object.assign(copies, { evidenceService: evidence });
    const purge = new PhotoPurgeService(s3 as never, evidence, logger as never);
    return {
      reports: new ReportsService(
        client as never,
        new AbilityFactory(client as never),
        new PhotoVisibilityService(client as never),
        s3 as never,
        purge,
        evidence,
        notifications as never,
        config as never,
        logger as never,
      ),
      moderation: new PlatformModerationService(client as never, s3 as never, evidence, logger as never),
      enforcement: new PlatformEnforcementService(client as never, s3 as never, evidence, purge, logger as never),
      upholder: new PlatformUpholdService(client as never, logger as never),
    };
  };
  let services: ReturnType<typeof servicesOn>;

  const setRole = (id: string, platformRole: PlatformRole | null) =>
    prisma.user.update({ where: { id }, data: { platformRole } });
  const newEvent = async (subjectRole: AccessLevel = AccessLevel.PARTICIPANT) => {
    const id = await createEvent(prisma, { coverS3Key: `event-covers/${randomUUID()}` });
    eventIds.push(id);
    await addMember(prisma, id, hostId, AccessLevel.ORGANIZER);
    await addMember(prisma, id, subjectId, subjectRole);
    return id;
  };
  const newPhoto = async (inEvent = eventId, content = `photo ${randomUUID()}`) => {
    const id = await createPhoto(prisma, inEvent, subjectId, { sha256: hashOf(content) });
    const { s3Key } = await prisma.photo.findUniqueOrThrow({ where: { id } });
    s3.objects.set(s3Key, content);
    return { id, s3Key };
  };
  const newReport = async ({ queue = ReportQueue.PLATFORM, ...data }: ReportData = {}) => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        reporterId: await createUser(prisma, SUB_PREFIX),
        reason: ReportReason.SPAM,
        targetType: ReportTargetType.MEMBER,
        reportedUserId: subjectId,
        queue,
        escalatedAt: queue === ReportQueue.PLATFORM ? new Date() : null,
        ...data,
      },
    });
    return id;
  };
  const onPhoto = ({ id, s3Key }: { id: string; s3Key: string }, data: ReportData = {}) =>
    newReport({
      targetType: ReportTargetType.PHOTO,
      photoId: id,
      evidence: { create: { objectS3Key: s3Key, subjectUserId: subjectId } },
      ...data,
    });
  const onEvent = (data: ReportData = {}) =>
    newReport({ targetType: ReportTargetType.EVENT, reportedUserId: null, ...data });
  const organizes = () =>
    prisma.eventAccess.updateMany({ where: { eventId, userId: subjectId }, data: { accessLevel: "ORGANIZER" } });

  const find = (id: string) => prisma.report.findUniqueOrThrow({ where: { id } });
  /** The status the moderator it is about is shown. */
  const shownToSubject = async (reportId: string) => {
    const page = await services.moderation.listReports(subjectId, { status: Object.values(ReportStatus) });
    const { items, aboutCaller } = PlatformReportMapper.toListResponseDto(page);
    expect(items.map(({ id }) => id)).not.toContain(reportId);
    return aboutCaller.find(({ id }) => id === reportId)?.status;
  };
  const eventNow = () => eventAsShown(prisma, eventId, "RESTORE");
  const restore = async (shown?: Awaited<ReturnType<typeof eventNow>>) =>
    services.enforcement.restoreEvent(eventId, deciderId, shown ?? (await eventNow()));
  const deleteReports = async () => {
    // One whose event is gone is only found by its reporter or its resolver.
    const theirs = { providerSub: { startsWith: SUB_PREFIX } };
    await prisma.report.deleteMany({ where: { OR: [{ reporter: theirs }, { resolvedBy: theirs }] } });
  };

  const setUp = async () => {
    s3 = fakeS3();
    services = servicesOn(prisma);
    deciderId = await createUser(prisma, SUB_PREFIX);
    hostId = await createUser(prisma, SUB_PREFIX);
    subjectId = await createUser(prisma, SUB_PREFIX);
    await setRole(deciderId, PlatformRole.MODERATOR);
    await setRole(subjectId, PlatformRole.MODERATOR);
    eventId = await newEvent();
  };
  const tearDown = async () => {
    await deleteReports();
    await cleanUp(prisma, eventIds.splice(0), SUB_PREFIX);
  };

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    // Another suite's leftover would count as a moderator who can act.
    expect(await prisma.user.count({ where: { platformRole: { not: null } } })).toBe(0);
  });
  beforeEach(async () => {
    jest.clearAllMocks();
    await setUp();
  });
  afterEach(tearDown);
  afterAll(() => prisma.$disconnect());

  /** A decision about something else: files the report under test for `reason`, and says what to do then. */
  type Decision = (reason: ReportReason) => Promise<{ reportId: string; decide: () => Promise<unknown> }>;
  const byPlatform = (reportId: string, action: "REMOVE_PHOTO" | "REMOVE_MEMBER" | "DISMISS", photos?: "DELETE") =>
    services.reports.resolveAsPlatform(reportId, deciderId, action, photos);
  const decisions: Record<string, Decision> = {
    "the event is suspended": async (reason) => {
      await organizes();
      const reportId = await onEvent({ reason });
      return { reportId, decide: () => services.enforcement.suspendEvent(eventId, deciderId) };
    },
    "the event is restored": async (reason) => {
      await organizes();
      await prisma.event.update({ where: { id: eventId }, data: { suspendedAt: new Date() } });
      const reportId = await onEvent({ reason });
      return { reportId, decide: () => restore() };
    },
    "the event is deleted": async (reason) => {
      await organizes();
      const reportId = await onEvent({ reason });
      return { reportId, decide: () => services.enforcement.deleteEvent(eventId, deciderId) };
    },
    "the event their photo is in is deleted": async (reason) => {
      const reportId = await onPhoto(await newPhoto(), { reason });
      return { reportId, decide: () => services.enforcement.deleteEvent(eventId, deciderId) };
    },
    "the event they are a member of is deleted": async (reason) => {
      const reportId = await newReport({ reason });
      return { reportId, decide: () => services.enforcement.deleteEvent(eventId, deciderId) };
    },
    "their photo is removed for another report": async (reason) => {
      const photo = await newPhoto();
      const [reportId, other] = [await onPhoto(photo, { reason }), await onPhoto(photo)];
      return { reportId, decide: () => byPlatform(other, "REMOVE_PHOTO") };
    },
    "another report on their photo is dismissed": async (reason) => {
      const photo = await newPhoto();
      const [reportId, other] = [await onPhoto(photo, { reason }), await onPhoto(photo)];
      return { reportId, decide: () => byPlatform(other, "DISMISS") };
    },
    "they are removed for another report, with their photos": async (reason) => {
      const [reportId, other] = [await onPhoto(await newPhoto(), { reason }), await newReport()];
      return { reportId, decide: () => byPlatform(other, "REMOVE_MEMBER", MEMBER_PHOTOS.DELETE) };
    },
    "they are removed for another report": async (reason) => {
      const [reportId, other] = [await newReport({ reason }), await newReport()];
      return { reportId, decide: () => byPlatform(other, "REMOVE_MEMBER") };
    },
    "another report about them is dismissed": async (reason) => {
      const [reportId, other] = [await newReport({ reason }), await newReport()];
      return { reportId, decide: () => byPlatform(other, "DISMISS") };
    },
    "an identical copy of their photo is removed elsewhere": async (reason) => {
      const elsewhere = await newEvent();
      const [mine, copy] = [await newPhoto(eventId, "twice"), await newPhoto(elsewhere, "twice")];
      const reportId = await onPhoto(mine, { reason });
      const other = await onPhoto(copy, { eventId: elsewhere, reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE });
      return { reportId, decide: () => byPlatform(other, "REMOVE_PHOTO") };
    },
    "they delete the photo themselves": async (reason) => {
      const photo = await newPhoto();
      const reportId = await onPhoto(photo, { reason, queue: ReportQueue.ORGANIZERS });
      const closer = { id: subjectId, role: ReportActorRole.SUBJECT };
      return {
        reportId,
        decide: () =>
          prisma.$transaction(async (tx) => {
            await closeReportsOnDeletedPhotos(tx, [photo.id], closer);
            await tx.photo.delete({ where: { id: photo.id } });
          }),
      };
    },
    "an organizer removes their photo for another report": async (reason) => {
      const photo = await newPhoto();
      const queue = ReportQueue.ORGANIZERS;
      const [reportId, other] = [await onPhoto(photo, { reason, queue }), await onPhoto(photo, { queue })];
      return { reportId, decide: () => services.reports.resolveReport(other, hostId, "REMOVE_PHOTO") };
    },
    "an organizer dismisses another report about them": async (reason) => {
      const queue = ReportQueue.ORGANIZERS;
      const [reportId, other] = [await newReport({ reason, queue }), await newReport({ queue })];
      return { reportId, decide: () => services.reports.resolveReport(other, hostId, "DISMISS") };
    },
    "an organizer passes on a severe report about them": async (reason) => {
      const queue = ReportQueue.ORGANIZERS;
      const [reportId, other] = [
        await newReport({ reason, queue }),
        await newReport({ queue, reason: ReportReason.VIOLENCE }),
      ];
      return { reportId, decide: () => services.reports.resolveReport(other, hostId, "DISMISS") };
    },
  };
  const names = Object.keys(decisions);

  it.each(names)("stays open when %s, whatever it is for", async (name) => {
    for (const reason of REASONS) {
      const { reportId, decide } = await decisions[name](reason);
      await decide();

      expect([reason, await find(reportId)]).toMatchObject([
        reason,
        { status: ReportStatus.OPEN, queue: ReportQueue.PLATFORM, closedReason: null, resolvedById: null },
      ]);
      expect([reason, await shownToSubject(reportId)]).toEqual([reason, ReportStatus.OPEN]);
      // The next reason starts over.
      await tearDown();
      await setUp();
    }
  });

  it.each(names)("closes when %s if it is about anyone else", async (name) => {
    await setRole(subjectId, null);
    const { reportId, decide } = await decisions[name](ReportReason.SPAM);
    await decide();

    const { status, escalationReasons } = await find(reportId);
    expect(status).not.toBe(ReportStatus.OPEN);
    expect(escalationReasons).toEqual([]);
  });

  it.each(names)("says why it is open after %s, and can be found right even without the role", async (name) => {
    const { reportId, decide } = await decisions[name](ReportReason.SPAM);
    await decide();
    const kept = await find(reportId);
    expect(kept.escalationReasons).toEqual([TARGET_IS_MODERATOR]);
    expect(kept.escalatedAt).not.toBeNull();
    await setRole(subjectId, null);

    if (kept.targetType === ReportTargetType.PHOTO) await byPlatform(reportId, "REMOVE_PHOTO");
    else if (kept.targetType === ReportTargetType.MEMBER && kept.eventId) await byPlatform(reportId, "REMOVE_MEMBER");
    else {
      // The event has to be dealt with first, and a restore just undid that.
      await prisma.event.updateMany({ where: { id: eventId }, data: { suspendedAt: new Date() } });
      await services.upholder.uphold(reportId, deciderId);
    }
    expect((await find(reportId)).status).toBe(ReportStatus.ACTIONED);
  });

  it("is told from the others as findReportsAbout does, for every kind of report there is", async () => {
    const organized = await newEvent(AccessLevel.ORGANIZER);
    const left = await newEvent(AccessLevel.ORGANIZER);
    const gone = await newEvent(AccessLevel.ORGANIZER);
    const photo = await newPhoto();
    const nobodys = { create: { objectS3Key: "event-covers/nobody", subjectUserId: null } };
    const theirs = { create: { objectS3Key: "event-covers/theirs", subjectUserId: subjectId } };
    const about = [
      await newReport(),
      await onPhoto(photo),
      await onPhoto(photo, { evidence: undefined }),
      await onPhoto(photo, { reportedUserId: null }),
      await onEvent({ evidence: theirs }),
      await onEvent({ eventId: organized }),
      await onEvent({ eventId: organized, evidence: nobodys }),
      await onEvent({ eventId: left }),
      await onEvent({ eventId: gone }),
    ];
    const notAbout = [
      await newReport({ reportedUserId: hostId }),
      await newReport({ reportedUserId: hostId, reporterId: subjectId }),
      await newReport({ reportedUserId: hostId, eventId: organized }),
      await newReport({ reportedUserId: hostId, eventId: left }),
      await newReport({ reportedUserId: hostId, eventId: gone }),
      await newReport({ reportedUserId: null }),
      await onPhoto(photo, { reportedUserId: null, evidence: nobodys }),
      await onEvent(),
      await onEvent({ evidence: nobodys }),
    ];
    await prisma.eventAccess.deleteMany({ where: { eventId: left, userId: subjectId } });
    await prisma.event.delete({ where: { id: gone } });

    const all = await prisma.report.findMany({
      where: { id: { in: [...about, ...notAbout] } },
      include: { evidence: true },
    });
    const others = await prisma.report.findMany({
      where: await withoutModeratorReports(prisma, { id: { in: all.map(({ id }) => id) } }),
    });
    expect([...(await findReportsAbout(prisma, subjectId, all)).keys()].sort()).toEqual([...about].sort());
    expect(others.map(({ id }) => id).sort()).toEqual([...notAbout].sort());
    for (const report of all) expect(await isModeratorReport(prisma, report)).toBe(about.includes(report.id));
  });

  describe("the role", () => {
    const isOpenOnceSuspended = async (reportId: string) => {
      await services.enforcement.suspendEvent(eventId, deciderId);
      return (await find(reportId)).status === ReportStatus.OPEN;
    };

    it("counts from when it is given, also for a report filed before", async () => {
      await setRole(subjectId, null);
      await organizes();
      const reportId = await onEvent();
      await setRole(subjectId, PlatformRole.ADMIN);
      expect(await isOpenOnceSuspended(reportId)).toBe(true);
    });

    it("no longer counts for what is decided after it is taken away", async () => {
      await organizes();
      const reportId = await onEvent();
      await setRole(subjectId, null);
      expect(await isOpenOnceSuspended(reportId)).toBe(false);
    });

    it("no longer counts once they are deleting their account", async () => {
      await organizes();
      const reportId = await onEvent();
      await prisma.user.update({ where: { id: subjectId }, data: { deletionStartedAt: new Date() } });
      expect(await isOpenOnceSuspended(reportId)).toBe(false);
    });
  });

  describe("UPHOLD", () => {
    it("closes one about a moderator, whatever it is for but an intimate image", async () => {
      await organizes();
      await prisma.event.update({ where: { id: eventId }, data: { suspendedAt: new Date() } });
      for (const reason of REASONS.filter((one) => one !== INTIMATE)) {
        const reportId = await onEvent({ reason });
        await services.upholder.uphold(reportId, deciderId);
        expect(await find(reportId)).toMatchObject({ status: "ACTIONED", closedReason: "EVENT_SUSPENDED" });
      }
    });

    /** An intimate-image report on the moderator's cover, and an identical photo in another event. */
    const onTheirCover = async () => {
      const content = `cover ${randomUUID()}`;
      await organizes();
      await prisma.event.update({ where: { id: eventId }, data: { coverUpdatedById: subjectId } });
      const { coverS3Key } = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
      s3.objects.set(coverS3Key!, content);
      const copy = await newPhoto(await newEvent(), content);
      const evidence = { create: { objectS3Key: coverS3Key!, subjectUserId: subjectId } };
      return { reportId: await onEvent({ reason: INTIMATE, evidence }), copy };
    };
    const afterwards: [string, () => Promise<unknown>][] = [
      ["running", () => Promise.resolve()],
      ["suspended", () => services.enforcement.suspendEvent(eventId, deciderId)],
      ["deleted", () => services.enforcement.deleteEvent(eventId, deciderId)],
    ];

    it.each(afterwards)("leaves an intimate image to its removal, with the event %s", async (_, happens) => {
      const { reportId, copy } = await onTheirCover();
      await happens();

      await expect(services.upholder.uphold(reportId, deciderId)).rejects.toMatchObject({ status: 400 });
      expect(await find(reportId)).toMatchObject({ status: ReportStatus.OPEN });

      await byPlatform(reportId, "REMOVE_PHOTO");
      expect(await find(reportId)).toMatchObject({ status: "ACTIONED", closedReason: "PHOTO_REMOVED" });
      expect(await prisma.event.count({ where: { id: eventId, coverS3Key: { not: null } } })).toBe(0);
      expect(await prisma.photo.count({ where: { id: copy.id } })).toBe(0);
    });

    it.each(afterwards)("isn't needed to dismiss an intimate-image report, with the event %s", async (_, happens) => {
      const { reportId } = await onTheirCover();
      await happens();
      await byPlatform(reportId, "DISMISS");
      expect((await find(reportId)).status).toBe(ReportStatus.DISMISSED);
    });

    it("is for child safety only on a report about anyone else", async () => {
      await prisma.user.update({
        where: { id: subjectId },
        data: { platformRole: null, suspendedAt: new Date() },
      });
      for (const reason of REASONS) {
        const outcome = await outcomeOf(services.upholder.uphold(await newReport({ reason }), deciderId));
        expect([reason, outcome === "succeeded"]).toEqual([reason, reason === ReportReason.CHILD_SAFETY]);
      }
    });
  });

  // A decision on the event itself locks its row, so a report on that event waits for it. This one doesn't.
  it("stays open when it is filed while they are being removed for another report", async () => {
    const other = await newReport();
    let late = "";
    // Between the read of what to keep and the write that closes the rest.
    const client = changedAfter(
      prisma,
      "Report",
      "findMany",
      async () => void (late = await newReport()),
      ({ where }) => JSON.stringify(where).includes('"formerOrganizers":{"some"'),
    );

    await servicesOn(client).reports.resolveAsPlatform(other, deciderId, "REMOVE_MEMBER");

    expect(await find(other)).toMatchObject({ status: ReportStatus.ACTIONED });
    expect(await find(late)).toMatchObject({ status: ReportStatus.OPEN });
  });

  // The organizer's removal logs how many it closed; a verdict doesn't.
  it.each<[string, number[], (reporterId: string) => Promise<unknown>]>([
    [
      "by an organizer",
      [1],
      (reporterId) =>
        new EventsService(
          prisma as never,
          new AbilityFactory(prisma as never),
          { purgeObjects: jest.fn() } as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          logger as never,
        ).removeUserFromEvent(eventId, hostId, reporterId),
    ],
    [
      "by a verdict on a report about them",
      [],
      async (reporterId) =>
        services.reports.resolveAsPlatform(await newReport({ reportedUserId: reporterId }), deciderId, "REMOVE_MEMBER"),
    ],
  ])("stays open when whoever filed it is removed from the event %s", async (_, closed, remove) => {
    const reporterId = await createUser(prisma, SUB_PREFIX);
    await addMember(prisma, eventId, reporterId, AccessLevel.PARTICIPANT);
    const theirs = { reporterId, queue: ReportQueue.ORGANIZERS };
    const minor = await onPhoto(await newPhoto(), theirs);
    const severe = await onPhoto(await newPhoto(), { ...theirs, reason: ReportReason.VIOLENCE });
    const aboutAnother = await newReport({ ...theirs, reportedUserId: hostId });
    logger.info.mockClear();

    await remove(reporterId);

    for (const id of [minor, severe]) {
      expect(await find(id)).toMatchObject({
        status: ReportStatus.OPEN,
        queue: ReportQueue.PLATFORM,
        escalationReasons: [TARGET_IS_MODERATOR],
      });
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "report.moved_to_platform",
          reportId: id,
          escalationReasons: ["target_is_moderator"],
        }),
        expect.any(String),
      );
    }
    expect(await find(aboutAnother)).toMatchObject({
      status: ReportStatus.DISMISSED,
      closedReason: ReportClosedReason.REPORTER_REMOVED,
    });
    const removals = logger.info.mock.calls
      .map(([fields]) => fields as { event: string; filedReportsClosed?: number })
      .filter(({ event }) => event === "event.member.removed");
    expect(removals.map(({ filedReportsClosed }) => filedReportsClosed)).toEqual(closed);
  });

  // The same report sent twice takes the event and then waits for the row of the first (docs/moderation.md §3).
  it("lets the event be deleted while someone sends the same one again", async () => {
    const photo = await newPhoto();
    const reportId = await onPhoto(photo, { queue: ReportQueue.ORGANIZERS });
    const { reporterId, eventTitle, reason } = await find(reportId);
    const other = newClient();
    let deleted: Promise<unknown> = Promise.resolve();

    const repeated = other.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Event" WHERE "id" = ${eventId}::uuid FOR KEY SHARE`;
      const isDeleting = new Promise<void>((resolve) => {
        const client = changedAfter(prisma, "Report", "updateManyAndReturn", () => Promise.resolve(resolve()));
        deleted = outcomeOf(servicesOn(client).enforcement.deleteEvent(eventId, deciderId));
        // With the event locked first, the delete waits for this one before it touches a report.
        void untilOneWaits(prisma).then(resolve, resolve);
      });
      await isDeleting;
      return tx.report.createMany({
        data: [{ eventId, eventTitle, reporterId, reason, targetType: "PHOTO", photoId: photo.id }],
        skipDuplicates: true,
      });
    });

    expect(await repeated).toEqual({ count: 0 });
    expect(await deleted).toBe("succeeded");
    expect(await find(reportId)).toMatchObject({
      status: ReportStatus.OPEN,
      queue: ReportQueue.PLATFORM,
      eventId: null,
    });
    await other.$disconnect();
  });

  it("is marked once, however often it is left open", async () => {
    await organizes();
    const reportId = await onEvent();
    await services.enforcement.suspendEvent(eventId, deciderId);
    await restore();
    await services.enforcement.deleteEvent(eventId, deciderId);
    expect((await find(reportId)).escalationReasons).toEqual([TARGET_IS_MODERATOR]);
  });

  describe("a moderator who filed one of them", () => {
    const recordedOwnCase = async (reportId: string) =>
      (await prisma.adminAuditEntry.findFirstOrThrow({ where: { reportId, actorId: deciderId } })).ownCase;

    it.each([
      ["nobody else could decide it", false],
      ["another moderator could", true],
    ])("may decide someone else's, which leaves theirs open, when %s", async (_, another) => {
      if (another) await setRole(await createUser(prisma, SUB_PREFIX), PlatformRole.MODERATOR);
      const theirs = await newReport({ reporterId: deciderId });
      const others = await newReport();

      await byPlatform(others, "DISMISS");

      expect(await recordedOwnCase(others)).toBe(false);
      expect(await find(theirs)).toMatchObject({ status: ReportStatus.OPEN });
    });

    it("still leaves theirs, and one that would close it, to another moderator", async () => {
      await setRole(await createUser(prisma, SUB_PREFIX), PlatformRole.MODERATOR);
      const theirs = await newReport({ reporterId: deciderId });
      expect(await outcomeOf(byPlatform(theirs, "DISMISS"))).toBe("CANNOT_RESOLVE_OWN_REPORT");

      // About someone who is no moderator, the two close together.
      await setRole(subjectId, null);
      expect(await outcomeOf(byPlatform(await newReport(), "DISMISS"))).toBe("CANNOT_RESOLVE_OWN_REPORT");
    });
  });

  describe("restoring an event under review", () => {
    const putUnderReview = () =>
      prisma.event.update({ where: { id: eventId }, data: { suspendedAt: new Date(), underReviewAt: new Date() } });
    const isUnderReview = async () => (await prisma.event.count({ where: { id: eventId, underReviewAt: null } })) === 0;
    /** The hourly job, with the gallery's last day behind it. */
    const closeTheGallery = async () => {
      const [galleryOpensAt, galleryClosesAt] = [48, 1].map((hours) => new Date(Date.now() - hours * HOUR_MS));
      await prisma.event.update({ where: { id: eventId }, data: { galleryOpensAt, galleryClosesAt } });
      const purge = { purgeObjects: () => Promise.resolve({ requested: 0, deleted: 0, failed: 0 }) };
      const plans = new EventPlanService(prisma as never);
      const settings = { getOrThrow: () => 100 };
      const args = [prisma as never, purge as never, plans, settings as never, logger as never] as const;
      await new GalleryCloseService(...args).closeDueGalleries();
    };

    it("keeps the review and the photos while a report about the event is open, whatever it is for", async () => {
      for (const reason of REASONS) {
        await organizes();
        await putUnderReview();
        const photo = await newPhoto();
        const reportId = await onEvent({ reason });

        await restore();
        expect([reason, await isUnderReview()]).toEqual([reason, true]);
        expect(await prisma.event.count({ where: { id: eventId, suspendedAt: null } })).toBe(1);
        await closeTheGallery();
        expect([reason, await prisma.photo.count({ where: { id: photo.id } })]).toEqual([reason, 1]);

        // Deciding it is what lets go of them.
        await byPlatform(reportId, "DISMISS");
        expect([reason, await isUnderReview()]).toEqual([reason, false]);
        await tearDown();
        await setUp();
      }
    });

    it("is done once when the request arrives twice, with the review still on", async () => {
      await organizes();
      await putUnderReview();
      await onEvent();
      const shown = await eventNow();

      await restore(shown);
      await restore(shown);

      expect(await isUnderReview()).toBe(true);
      expect(await prisma.adminAuditEntry.count({ where: { eventId, action: "EVENT_RESTORED" } })).toBe(1);
    });

    it("records nothing when only the review is left, and a report keeps it", async () => {
      await organizes();
      await prisma.event.update({ where: { id: eventId }, data: { underReviewAt: new Date() } });
      await onEvent();

      await restore();

      expect(await isUnderReview()).toBe(true);
      expect(await prisma.adminAuditEntry.count({ where: { eventId } })).toBe(0);
    });

    it("ends the review when it closes every report about the event", async () => {
      await setRole(subjectId, null);
      await organizes();
      await putUnderReview();
      await onEvent();
      // One about someone in it doesn't keep a review up.
      await newReport();

      await restore();
      expect(await isUnderReview()).toBe(false);
    });
  });

  // No decision is refused for a report that it leaves open: nobody dismisses that one unread.
  describe("a report filed after the page was opened", () => {
    it.each([
      ["doesn't stop a restore", true, null],
      [
        "stops it when it is about nobody on the team, since the restore would dismiss it",
        false,
        "CHANGED_SINCE_SHOWN",
      ],
    ])("%s", async (_, isModerator, refusal) => {
      if (!isModerator) await setRole(subjectId, null);
      await organizes();
      await prisma.event.update({ where: { id: eventId }, data: { suspendedAt: new Date() } });
      const shown = await eventNow();
      const reportId = await onEvent();

      expect(await outcomeOf(restore(shown))).toBe(refusal ?? "succeeded");
      expect(await find(reportId)).toMatchObject({ status: ReportStatus.OPEN });
    });

    it.each([
      ["doesn't stop the dismissal of another report about them", true, null],
      ["stops it when they aren't on the team", false, "CHANGED_SINCE_SHOWN"],
    ])("%s", async (_, isModerator, refusal) => {
      if (!isModerator) await setRole(subjectId, null);
      const reportId = await newReport();
      const report = await services.moderation.getReport(reportId);
      const [loss, newestTargetReportAt] = await Promise.all([
        services.reports.lossIfDismissed(report, deciderId),
        services.reports.newestTargetReportAt(report, deciderId),
      ]);
      const late = await newReport();

      const dismissal = services.reports.resolveAsPlatform(reportId, deciderId, "DISMISS", undefined, {
        loss,
        newestTargetReportAt,
      });
      expect(await outcomeOf(dismissal)).toBe(refusal ?? "succeeded");
      expect(await find(late)).toMatchObject({ status: ReportStatus.OPEN });
    });
  });

  it("doesn't tell someone again that they were removed when an organizer decides about their photo", async () => {
    await setRole(subjectId, null);
    const queue = ReportQueue.ORGANIZERS;
    const [member, photo] = [await newReport({ queue }), await onPhoto(await newPhoto(), { queue })];
    const told = () => notifications.notify.mock.calls.map((call: unknown[]) => call[1]);
    await services.reports.resolveReport(member, hostId, "REMOVE_MEMBER");
    expect(told()).toEqual([NotificationType.MEMBER_REMOVED]);

    await services.reports.resolveReport(photo, hostId, "REMOVE_MEMBER");
    expect(told()).toEqual([NotificationType.MEMBER_REMOVED, NotificationType.PHOTO_REMOVED]);
  });

  it("tells them once that they were removed, however many reports are found right", async () => {
    const [one, two] = [await newReport(), await newReport()];
    await byPlatform(one, "REMOVE_MEMBER");
    const told = notifications.notify.mock.calls.length;
    expect(told).toBeGreaterThan(0);
    await byPlatform(two, "REMOVE_MEMBER");
    expect(notifications.notify).toHaveBeenCalledTimes(told);
    expect(await find(two)).toMatchObject({ status: "ACTIONED", closedReason: ReportClosedReason.MEMBER_REMOVED });
  });

  it("keeps the photo when another report on it is dismissed after the gallery closed, and the answer says so", async () => {
    const [galleryOpensAt, galleryClosesAt] = [48, 1].map((hours) => new Date(Date.now() - hours * HOUR_MS));
    await prisma.event.update({ where: { id: eventId }, data: { galleryOpensAt, galleryClosesAt } });
    const photo = await newPhoto();
    const reportId = await onPhoto(photo);
    await onPhoto(photo);
    const lost = async () => services.reports.lossIfDismissed(await services.moderation.getReport(reportId), deciderId);

    expect(await lost()).toEqual({ photos: 0, event: false });
    await setRole(subjectId, null);
    expect(await lost()).toEqual({ photos: 1, event: false });
  });

  it("is overdue a day after it came to the platform, and announced again weekly, with its event gone", async () => {
    const reportId = await newReport({ queue: ReportQueue.ORGANIZERS });
    await services.enforcement.deleteEvent(eventId, deciderId);
    /** Whether the hourly check announced it, run so long from now. */
    const isAnnouncedAfter = async (hours: number) => {
      const now = new Date(Date.now() + hours * HOUR_MS);
      await services.reports.reportStaleReports(now);
      return (await find(reportId)).overdueAlertedAt?.getTime() === now.getTime();
    };

    expect(await isAnnouncedAfter(23)).toBe(false);
    expect(await isAnnouncedAfter(25)).toBe(true);
    expect(await isAnnouncedAfter(26)).toBe(false);
    expect(await isAnnouncedAfter(25 + 8 * 24)).toBe(true);
  });
});
