/**
 * A child-safety report always gets its own decision (docs/moderation.md §3),
 * against a real Postgres and an S3 that is a map in memory: whatever else is
 * decided about the photo, the member or the event, it stays OPEN with its
 * evidence, and can still be upheld or dismissed. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * holding no moderators. It creates its own users and events and deletes them
 * afterwards. Push notifications and the logger are stubs.
 */
import { createHash, randomUUID } from "crypto";
import { Readable } from "node:stream";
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
import { MEMBER_PHOTOS } from "src/events/event-membership";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { PlatformUpholdService } from "src/moderation/platform/platform-uphold.service";
import { ReportsService } from "src/moderation/reports.service";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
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
const SUB_PREFIX = "dbtest|childsafety|";
const HOUR_MS = 60 * 60 * 1000;
const { CHILD_SAFETY, NON_CONSENSUAL_INTIMATE_IMAGE: INTIMATE, SPAM } = ReportReason;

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
    getObjectStream: (key: string) =>
      Promise.resolve(objects.has(key) ? { body: Readable.from([Buffer.from(read(key))]) } : null),
    deleteObject: (key: string) => Promise.resolve(void objects.delete(key)),
    deleteObjects: (keys: string[]) => {
      keys.forEach((key) => objects.delete(key));
      return Promise.resolve({ deleted: keys, failed: [] });
    },
  };
};

describeDbSuite("child safety verdict")("a child-safety report next to other decisions, against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const config = { getOrThrow: () => 365 };
  const notifications = {
    notify: jest.fn().mockResolvedValue(1),
    notifyPhotoRemoved: jest.fn().mockResolvedValue(1),
    kick: jest.fn(),
  };
  const eventIds: string[] = [];
  let s3: ReturnType<typeof fakeS3>;
  let reports: ReportsService;
  let moderation: PlatformModerationService;
  let enforcement: PlatformEnforcementService;
  let upholder: PlatformUpholdService;
  let eventId: string;
  let moderatorId: string;
  let organizerId: string;
  let memberId: string;
  let photo: { id: string; s3Key: string };
  /** The photo's content, different each time so that no case finds another's. */
  let bytes: string;

  const newEvent = async () => {
    const id = await createEvent(prisma, { coverS3Key: `event-covers/${randomUUID()}` });
    eventIds.push(id);
    await addMember(prisma, id, organizerId, AccessLevel.ORGANIZER);
    await addMember(prisma, id, memberId, AccessLevel.PARTICIPANT);
    return id;
  };
  const newPhoto = async (inEvent: string, content = bytes) => {
    const id = await createPhoto(prisma, inEvent, memberId, { sha256: hashOf(content) });
    const { s3Key } = await prisma.photo.findUniqueOrThrow({ where: { id } });
    s3.objects.set(s3Key, content);
    return { id, s3Key };
  };
  const newReport = async (reason: ReportReason, data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        reporterId: await createUser(prisma, SUB_PREFIX),
        reason,
        targetType: ReportTargetType.MEMBER,
        reportedUserId: memberId,
        queue: ReportQueue.PLATFORM,
        escalatedAt: new Date(),
        ...data,
      },
    });
    return id;
  };
  const onPhoto = (reason: ReportReason, of = photo, inEvent = eventId) =>
    newReport(reason, {
      eventId: inEvent,
      targetType: ReportTargetType.PHOTO,
      photoId: of.id,
      evidence: { create: { objectS3Key: of.s3Key, subjectUserId: memberId } },
    });
  const onEvent = (reason: ReportReason) =>
    newReport(reason, { targetType: ReportTargetType.EVENT, reportedUserId: null });

  const decide = (reportId: string, action: "REMOVE_PHOTO" | "REMOVE_MEMBER" | "DISMISS", photos?: "KEEP" | "DELETE") =>
    reports.resolveAsPlatform(reportId, moderatorId, action, photos);
  const find = (id: string) => prisma.report.findUniqueOrThrow({ where: { id } });
  const expectOpen = async (...ids: string[]) => {
    for (const id of ids) {
      expect(await find(id)).toMatchObject({
        status: ReportStatus.OPEN,
        queue: ReportQueue.PLATFORM,
        closedReason: null,
        resolvedById: null,
      });
    }
  };
  const isUp = async (id: string) => (await prisma.photo.count({ where: { id } })) === 1;
  /** What a moderator sees when they open the evidence. */
  const evidenceOf = async (reportId: string) => {
    const { body } = await moderation.openEvidence(reportId, moderatorId);
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(Buffer.from(chunk as Buffer));
    return Buffer.concat(chunks).toString();
  };

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    // Another suite's leftover would count as a moderator who can act.
    expect(await prisma.user.count({ where: { platformRole: { not: null } } })).toBe(0);
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    s3 = fakeS3();
    bytes = `photo ${randomUUID()}`;
    const args = [prisma as never, s3 as never, config as never] as const;
    const copies = new IdenticalCopiesService(...args, undefined as never, logger as never);
    const evidence = new EvidenceService(...args, logger as never, copies);
    Object.assign(copies, { evidenceService: evidence });
    const purge = new PhotoPurgeService(s3 as never, evidence, logger as never);
    reports = new ReportsService(
      prisma as never,
      new AbilityFactory(prisma as never),
      new PhotoVisibilityService(prisma as never),
      s3 as never,
      purge,
      evidence,
      notifications as never,
      config as never,
      logger as never,
    );
    moderation = new PlatformModerationService(prisma as never, s3 as never, evidence, logger as never);
    enforcement = new PlatformEnforcementService(prisma as never, s3 as never, evidence, purge, logger as never);
    upholder = new PlatformUpholdService(prisma as never, logger as never);

    moderatorId = await createUser(prisma, SUB_PREFIX);
    await prisma.user.update({ where: { id: moderatorId }, data: { platformRole: PlatformRole.MODERATOR } });
    organizerId = await createUser(prisma, SUB_PREFIX);
    memberId = await createUser(prisma, SUB_PREFIX);
    eventId = await newEvent();
    photo = await newPhoto(eventId);
  });

  afterEach(async () => {
    // A report whose event is gone is only found by its reporter or its resolver.
    await prisma.report.deleteMany({ where: { reporter: { providerSub: { startsWith: SUB_PREFIX } } } });
    await cleanUp(prisma, eventIds.splice(0), SUB_PREFIX);
  });
  afterAll(() => prisma.$disconnect());

  it("dismissing a report whose event was deleted leaves those from other deleted events open", async () => {
    const otherEventId = await newEvent();
    const dismissed = await newReport(CHILD_SAFETY);
    const elsewhere = await newReport(CHILD_SAFETY, { eventId: otherEventId });
    await enforcement.deleteEvent(eventId, moderatorId);
    await enforcement.deleteEvent(otherEventId, moderatorId);
    const shown = await reports.newestTargetReportAt(await moderation.getReport(dismissed), moderatorId);

    await decide(dismissed, "DISMISS");

    expect(await find(dismissed)).toMatchObject({ status: ReportStatus.DISMISSED });
    await expectOpen(elsewhere);
    // Nor was the other one something the moderator had to have seen.
    expect(shown).toEqual((await find(dismissed)).createdAt);
  });

  describe("an ordinary verdict", () => {
    it.each<["REMOVE_PHOTO" | "REMOVE_MEMBER", "DELETE" | undefined]>([
      ["REMOVE_PHOTO", undefined],
      ["REMOVE_MEMBER", undefined],
      ["REMOVE_MEMBER", "DELETE"],
    ])("%s (photos: %s) leaves the photo's child-safety report open, with its evidence", async (action, photos) => {
      const childSafety = await onPhoto(CHILD_SAFETY);
      const aboutMember = await newReport(CHILD_SAFETY);
      const ordinary = await onPhoto(SPAM);
      const sameTarget = await onPhoto(SPAM);

      await decide(ordinary, action, photos);

      expect(await isUp(photo.id)).toBe(false);
      expect(await find(sameTarget)).toMatchObject({ status: ReportStatus.ACTIONED });
      await expectOpen(childSafety, aboutMember);
      expect(await evidenceOf(childSafety)).toBe(bytes);
    });

    it("leaves the ones on the member's other photos open too when those are deleted", async () => {
      const second = await newPhoto(eventId, "another photo");
      const childSafety = await onPhoto(CHILD_SAFETY, second);
      const ordinary = await newReport(SPAM);

      await decide(ordinary, "REMOVE_MEMBER", MEMBER_PHOTOS.DELETE);

      expect(await isUp(second.id)).toBe(false);
      await expectOpen(childSafety);
      expect(await evidenceOf(childSafety)).toBe("another photo");
    });

    it("leaves identical photos elsewhere up until the child-safety report has its own", async () => {
      const childSafety = await onPhoto(CHILD_SAFETY);
      const copy = await newPhoto(await newEvent());

      await decide(await onPhoto(SPAM), "REMOVE_PHOTO");
      expect(await isUp(copy.id)).toBe(true);

      await decide(childSafety, "REMOVE_PHOTO");
      expect(await isUp(copy.id)).toBe(false);
      expect(await find(childSafety)).toMatchObject({ status: "ACTIONED", closedReason: "PHOTO_REMOVED" });
    });
  });

  it("stays open on an identical photo removed as a copy of an intimate image", async () => {
    const elsewhere = await newEvent();
    const copy = await newPhoto(elsewhere);
    const childSafety = await onPhoto(CHILD_SAFETY, copy, elsewhere);
    const ordinary = await onPhoto(SPAM, copy, elsewhere);

    await decide(await onPhoto(INTIMATE), "REMOVE_PHOTO");

    expect(await isUp(copy.id)).toBe(false);
    expect(await find(ordinary)).toMatchObject({ status: ReportStatus.ACTIONED });
    await expectOpen(childSafety);
    expect(await evidenceOf(childSafety)).toBe(bytes);
  });

  describe("a verdict on a child-safety report", () => {
    it("closes the others on the same photo", async () => {
      const [first, second] = [await onPhoto(CHILD_SAFETY), await onPhoto(CHILD_SAFETY)];
      await decide(first, "REMOVE_PHOTO");
      expect(await find(second)).toMatchObject({ status: "ACTIONED", closedReason: "PHOTO_REMOVED" });
    });

    it("closes the others on the same photo when it is gone already", async () => {
      const [first, second] = [await onPhoto(CHILD_SAFETY), await onPhoto(CHILD_SAFETY)];
      const onAnother = await onPhoto(CHILD_SAFETY, await newPhoto(eventId, "another photo"));
      await decide(await onPhoto(SPAM), "REMOVE_PHOTO");
      await expectOpen(first, second);

      await decide(first, "REMOVE_PHOTO");

      expect(await find(second)).toMatchObject({ status: "ACTIONED", closedReason: "PHOTO_REMOVED" });
      await expectOpen(onAnother);
    });

    it("closes the ones on identical photos in other events, which go with it", async () => {
      const elsewhere = await newEvent();
      const copy = await newPhoto(elsewhere);
      const onCopy = await onPhoto(CHILD_SAFETY, copy, elsewhere);

      await decide(await onPhoto(CHILD_SAFETY), "REMOVE_PHOTO");

      expect(await isUp(copy.id)).toBe(false);
      expect(await find(onCopy)).toMatchObject({ status: "ACTIONED", closedReason: "PHOTO_REMOVED" });
    });

    it("closes the others about the same member, not those on their photos", async () => {
      const [first, second] = [await newReport(CHILD_SAFETY), await newReport(CHILD_SAFETY)];
      const childSafetyOnPhoto = await onPhoto(CHILD_SAFETY);

      await decide(first, "REMOVE_MEMBER", MEMBER_PHOTOS.DELETE);

      expect(await find(second)).toMatchObject({ status: "ACTIONED", closedReason: "MEMBER_REMOVED" });
      await expectOpen(childSafetyOnPhoto);
      expect(await evidenceOf(childSafetyOnPhoto)).toBe(bytes);
    });

    it("on one photo leaves those on the member's other photos open", async () => {
      const second = await newPhoto(eventId, "another photo");
      const other = await onPhoto(CHILD_SAFETY, second);
      const samePhoto = await onPhoto(CHILD_SAFETY);

      await decide(await onPhoto(CHILD_SAFETY), "REMOVE_MEMBER", MEMBER_PHOTOS.DELETE);

      expect(await find(samePhoto)).toMatchObject({ status: "ACTIONED", closedReason: "MEMBER_REMOVED" });
      await expectOpen(other);
    });
  });

  describe("suspending", () => {
    it("the account leaves it open, to be upheld next", async () => {
      const childSafety = await newReport(CHILD_SAFETY);
      const ordinary = await newReport(SPAM);

      await enforcement.suspendUser(memberId, moderatorId);

      expect(await find(ordinary)).toMatchObject({ status: "ACTIONED", closedReason: "ACCOUNT_SUSPENDED" });
      await expectOpen(childSafety);
      await upholder.uphold(childSafety, moderatorId);
      expect(await find(childSafety)).toMatchObject({ status: "ACTIONED", closedReason: "ACCOUNT_SUSPENDED" });
    });

    it("the event leaves it open, to be upheld next", async () => {
      const childSafety = await onEvent(CHILD_SAFETY);
      const ordinary = await onEvent(SPAM);

      await enforcement.suspendEvent(eventId, moderatorId);

      expect(await find(ordinary)).toMatchObject({ status: "ACTIONED", closedReason: "EVENT_SUSPENDED" });
      await expectOpen(childSafety);
      await upholder.uphold(childSafety, moderatorId);
      expect(await find(childSafety)).toMatchObject({ status: "ACTIONED", closedReason: "EVENT_SUSPENDED" });
    });
  });

  it("restoring the event leaves it open, and the event under review until it is decided", async () => {
    const isUnderReview = async () => (await prisma.event.count({ where: { id: eventId, underReviewAt: null } })) === 0;
    await prisma.event.update({ where: { id: eventId }, data: { suspendedAt: new Date(), underReviewAt: new Date() } });
    const childSafety = await onEvent(CHILD_SAFETY);
    const ordinary = await onEvent(SPAM);
    await enforcement.restoreEvent(eventId, moderatorId, await eventAsShown(prisma, eventId, "RESTORE"));
    expect(await find(ordinary)).toMatchObject({ status: ReportStatus.DISMISSED });
    await expectOpen(childSafety);
    expect(await isUnderReview()).toBe(true);
    await decide(childSafety, "DISMISS");
    expect(await find(childSafety)).toMatchObject({ status: ReportStatus.DISMISSED });
    expect(await isUnderReview()).toBe(false);
  });

  it("doesn't stop a restore when it was filed after the page was opened: the restore leaves it open", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { suspendedAt: new Date() } });
    const shown = await eventAsShown(prisma, eventId, "RESTORE");
    const childSafety = await onEvent(CHILD_SAFETY);

    await enforcement.restoreEvent(eventId, moderatorId, shown);
    await expectOpen(childSafety);
  });

  it("deleting the event leaves every one of them open, and each can still be upheld", async () => {
    const aboutEvent = await onEvent(CHILD_SAFETY);
    const aboutMember = await newReport(CHILD_SAFETY);
    const aboutPhoto = await onPhoto(CHILD_SAFETY);
    const ordinary = await onPhoto(SPAM);

    await enforcement.deleteEvent(eventId, moderatorId);

    expect(await find(ordinary)).toMatchObject({ status: "ACTIONED", closedReason: "EVENT_DELETED" });
    await expectOpen(aboutEvent, aboutMember, aboutPhoto);
    expect(await evidenceOf(aboutPhoto)).toBe(bytes);

    await decide(aboutPhoto, "REMOVE_PHOTO");
    await upholder.uphold(aboutMember, moderatorId);
    await upholder.uphold(aboutEvent, moderatorId);
    expect(await find(aboutPhoto)).toMatchObject({ status: "ACTIONED", closedReason: "PHOTO_REMOVED" });
    for (const id of [aboutMember, aboutEvent]) {
      expect(await find(id)).toMatchObject({ status: "ACTIONED", closedReason: "EVENT_DELETED" });
    }
  });

  it("an organizer removing the member and their photos leaves it open", async () => {
    const childSafety = await onPhoto(CHILD_SAFETY);
    const aboutMember = await newReport(CHILD_SAFETY);
    const ordinary = await newReport(SPAM, { queue: ReportQueue.ORGANIZERS, escalatedAt: null });

    await reports.resolveReport(ordinary, organizerId, "REMOVE_MEMBER", MEMBER_PHOTOS.DELETE);

    expect(await isUp(photo.id)).toBe(false);
    await expectOpen(childSafety, aboutMember);
    expect(await evidenceOf(childSafety)).toBe(bytes);
  });

  it("the member hears once that they were removed, not again when the report left open is decided", async () => {
    const childSafety = await newReport(CHILD_SAFETY);
    const removals = () => notifications.notify.mock.calls.filter(([, type]) => type === "MEMBER_REMOVED").length;

    await decide(await newReport(SPAM), "REMOVE_MEMBER");
    expect(removals()).toBe(1);

    await decide(childSafety, "REMOVE_MEMBER");
    expect(await find(childSafety)).toMatchObject({ status: "ACTIONED", closedReason: "MEMBER_REMOVED" });
    expect(removals()).toBe(1);
  });

  it("still runs out of time and is announced after another verdict", async () => {
    const childSafety = await onPhoto(CHILD_SAFETY);
    await prisma.report.update({
      where: { id: childSafety },
      data: { escalatedAt: new Date(Date.now() - 25 * HOUR_MS) },
    });
    await decide(await onPhoto(SPAM), "REMOVE_PHOTO");

    await reports.reportStaleReports();

    expect((await find(childSafety)).overdueAlertedAt).not.toBeNull();
  });

  it("isn't counted among the reports the verdict closed", async () => {
    await onPhoto(CHILD_SAFETY);
    await onPhoto(SPAM);
    await decide(await onPhoto(SPAM), "REMOVE_PHOTO");
    expect(await prisma.adminAuditEntry.findMany({ where: { actorId: moderatorId } })).toMatchObject([
      { action: "REPORT_PHOTO_REMOVED", details: { closedReports: 2, deletedPhotos: 1 } },
    ]);
  });
});
