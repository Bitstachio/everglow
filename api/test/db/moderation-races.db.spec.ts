/**
 * Moderation requests that lose a race, against a real Postgres. Each test
 * makes the competing change right after the read the request under test acts
 * on, or runs two requests at once. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards. S3, push
 * notifications and the logger are stubs.
 */
import { randomBytes } from "crypto";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import {
  AccountDeletionPhotoPolicy,
  AccessLevel,
  Prisma,
  PrismaClient,
  ReportHoldReason,
  ReportReason,
  ReportStatus,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EventsService } from "src/events/events.service";
import { BlocksService } from "src/moderation/blocks.service";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { ShownBeforeDismissalDto } from "src/moderation/platform/dto/platform-report-actions.dto";
import { coverVersionOf } from "src/moderation/platform/event-covers";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import {
  authorityPreservedUntil,
  PlatformModerationService,
} from "src/moderation/platform/platform-moderation.service";
import { ReportsService } from "src/moderation/reports.service";
import { GalleryCloseService } from "src/photos/gallery-close.service";
import { PhotoDerivativeOrphanSource } from "src/photos/photo-derivative-orphan-source";
import { PhotoOrphanSource } from "src/photos/photo-orphan-source";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { buildPhotoDerivativeS3Keys } from "src/photos/photos.constants";
import { PhotosService } from "src/photos/photos.service";
import { EventPlanService } from "src/plans/event-plan.service";
import { AccountDeletionOutboxService } from "src/users/account-deletion-outbox.service";
import { AccountDeletionPrepService } from "src/users/account-deletion-prep.service";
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
  reportAsShown,
  untilOneWaits,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|modraces|";
const DAY_MS = 24 * 60 * 60 * 1000;
const NEVER_REPORTED = { authorityReference: null, authorityReportedAt: null };

describeDbSuite("moderation races")("moderation races against Postgres", () => {
  const a = newClient();
  const b = newClient();
  const eventIds: string[] = [];
  const reportIds: string[] = [];
  let eventId: string;
  let organizerId: string;
  /** No part in the event, so its cases are theirs to decide. */
  let moderatorId: string;
  let reporterId: string;
  let memberId: string;

  const s3 = {
    copyObject: jest.fn().mockResolvedValue({ sha256: null }),
    deleteObject: jest.fn().mockResolvedValue(undefined),
    deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] as { key: string }[] })),
    headObject: jest.fn().mockResolvedValue({ exists: true }),
  };
  const config = { getOrThrow: (key: string) => (key === "moderation.evidenceJobBatchSize" ? 50 : 365) };
  const noCopies = { removeCopies: () => Promise.resolve([]), findReportsWithCopiesLeft: () => Promise.resolve([]) };

  const evidenceOn = (prisma: unknown) =>
    new EvidenceService(prisma as never, s3 as never, config as never, quietLogger() as never, noCopies as never);
  const reportsOn = (prisma: unknown, settings: object = config) =>
    new ReportsService(
      prisma as never,
      new AbilityFactory(prisma as never),
      new PhotoVisibilityService(prisma as never),
      s3 as never,
      { purgeObjects: jest.fn() } as never,
      evidenceOn(prisma) as never,
      {
        notify: jest.fn().mockResolvedValue(0),
        notifyPhotoRemoved: jest.fn().mockResolvedValue(0),
        notifyReportToCheck: jest.fn().mockResolvedValue(0),
        kick: jest.fn(),
      } as never,
      settings as never,
      quietLogger() as never,
    );
  const photoS3 = { deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })) };
  const photosOn = (prisma: unknown) =>
    new PhotosService(
      prisma as never,
      new AbilityFactory(prisma as never),
      photoS3 as never,
      {} as never,
      new PhotoVisibilityService(prisma as never),
      evidenceOn(prisma) as never,
      {} as never,
      new PhotoPurgeService(photoS3 as never, evidenceOn(prisma), quietLogger() as never),
      quietLogger() as never,
    );
  /** Removes identical copies, with the evidence service the app wires it to. */
  const copiesOn = (prisma: unknown) => {
    const copies = new IdenticalCopiesService(
      prisma as never,
      s3 as never,
      config as never,
      undefined as never,
      quietLogger() as never,
    );
    Object.assign(copies, {
      evidenceService: new EvidenceService(
        prisma as never,
        s3 as never,
        config as never,
        quietLogger() as never,
        copies,
      ),
    });
    return copies;
  };
  const platformOn = (prisma: unknown) =>
    new PlatformModerationService(prisma as never, s3 as never, evidenceOn(prisma) as never, quietLogger() as never);
  const enforcementOn = (prisma: unknown) =>
    new PlatformEnforcementService(
      prisma as never,
      s3 as never,
      evidenceOn(prisma) as never,
      { purgeObjects: jest.fn() } as never,
      quietLogger() as never,
    );

  const newMember = async (accessLevel: AccessLevel) => {
    const id = await createUser(a, SUB_PREFIX);
    await addMember(a, eventId, id, accessLevel);
    return id;
  };

  const newReport = async (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
    const { id } = await a.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        reporterId,
        targetType: "MEMBER",
        reportedUserId: memberId,
        reason: ReportReason.OTHER,
        ...data,
      },
    });
    reportIds.push(id);
    return id;
  };

  /** A report the platform closed, long enough ago for the retention purge. */
  const newExpiredReport = (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) =>
    newReport({
      status: ReportStatus.ACTIONED,
      closedReason: "MEMBER_REMOVED",
      closedByRole: "PLATFORM",
      queue: "PLATFORM",
      resolvedAt: new Date(Date.now() - 400 * DAY_MS),
      ...data,
    });

  const reset = async () => {
    await a.report.deleteMany({ where: { id: { in: reportIds.splice(0) } } });
    await cleanUp(a, eventIds.splice(0), SUB_PREFIX);
  };

  beforeAll(() => Promise.all([a.$connect(), b.$connect()]));

  beforeEach(async () => {
    jest.clearAllMocks();
    eventId = await createEvent(a);
    eventIds.push(eventId);
    organizerId = await newMember(AccessLevel.ORGANIZER);
    ({ id: moderatorId } = await createModerator(a, SUB_PREFIX));
    reporterId = await newMember(AccessLevel.PARTICIPANT);
    memberId = await newMember(AccessLevel.PARTICIPANT);
  });

  afterEach(reset);

  afterAll(() => Promise.all([a.$disconnect(), b.$disconnect()]));

  describe("reporting something another request just deleted", () => {
    const dto = { reason: ReportReason.OTHER };

    it("answers 404 for a photo", async () => {
      const photoId = await createPhoto(a, eventId, memberId);
      const late = reportsOn(changedAfter(a, "Report", "findFirst", () => b.photo.delete({ where: { id: photoId } })));

      expect(await outcomeOf(late.reportPhoto(photoId, reporterId, dto))).toBeInstanceOf(NotFoundException);
    });

    it("files the report on a kept photo whose uploader's account was deleted", async () => {
      const photoId = await createPhoto(a, eventId, memberId);
      const late = reportsOn(changedAfter(a, "Report", "findFirst", () => b.user.delete({ where: { id: memberId } })));

      expect(await outcomeOf(late.reportPhoto(photoId, reporterId, dto))).toBe("succeeded");
      expect(await a.report.findMany({ where: { photoId }, select: { reportedUserId: true } })).toEqual([
        { reportedUserId: null },
      ]);
    });

    it("answers TARGET_NOT_A_MEMBER for a member", async () => {
      const late = reportsOn(changedAfter(a, "Report", "findFirst", () => b.user.delete({ where: { id: memberId } })));

      expect(await outcomeOf(late.reportMember(eventId, memberId, reporterId, dto))).toBe("TARGET_NOT_A_MEMBER");
    });

    it("answers TARGET_NOT_A_MEMBER for a member whose account is being deleted, and takes a report on their photo", async () => {
      const photoId = await createPhoto(a, eventId, memberId);
      await b.user.update({ where: { id: memberId }, data: { deletionStartedAt: new Date() } });

      expect(await outcomeOf(reportsOn(a).reportMember(eventId, memberId, reporterId, dto))).toBe(
        "TARGET_NOT_A_MEMBER",
      );
      expect(await a.report.count({ where: { eventId } })).toBe(0);
      expect(await outcomeOf(reportsOn(a).reportPhoto(photoId, reporterId, dto))).toBe("succeeded");
    });

    it("answers 404 for an event", async () => {
      const late = reportsOn(changedAfter(a, "Report", "findFirst", () => b.event.delete({ where: { id: eventId } })));

      expect(await outcomeOf(late.reportEvent(eventId, reporterId, dto))).toBeInstanceOf(NotFoundException);
    });
  });

  describe("reporting something whose image changes at the same moment", () => {
    const keyOf = (name: string) => `dbtest/${eventId}/${name}`;
    let photoId: string;

    beforeEach(async () => {
      photoId = await createPhoto(a, eventId, memberId);
      await a.event.update({ where: { id: eventId }, data: { coverS3Key: keyOf("old cover") } });
      await a.userDetails.update({ where: { userId: memberId }, data: { avatarS3Key: keyOf("old picture") } });
    });

    const file = (target: string, prisma: unknown = a, reason: ReportReason = ReportReason.NUDITY_OR_SEXUAL) => {
      if (target === "photo") return reportsOn(prisma).reportPhoto(photoId, reporterId, { reason });
      if (target === "member") return reportsOn(prisma).reportMember(eventId, memberId, reporterId, { reason });
      return reportsOn(prisma).reportEvent(eventId, reporterId, { reason });
    };
    const change = (target: string, key: string | null): Promise<unknown> => {
      if (target === "photo") return b.photo.update({ where: { id: photoId }, data: { s3Key: key! } });
      if (target === "member") {
        return b.userDetails.update({ where: { userId: memberId }, data: { avatarS3Key: key } });
      }
      return b.event.update({ where: { id: eventId }, data: { coverS3Key: key } });
    };
    const kept = () =>
      a.report.findMany({
        where: { eventId },
        select: { pictureKey: true, evidence: { select: { objectS3Key: true } } },
      });

    it.each([
      ["photo", "new", ""],
      ["member", "new", "new"],
      ["member", null, ""],
      ["event", "new", "new"],
      ["event", null, ""],
    ])("names the image there is when the report is saved (%s: %s)", async (target, name, pictureName) => {
      const key = name && keyOf(name);
      const late = changedAfter(a, "Report", "findFirst", () => change(target, key));

      expect(await outcomeOf(file(target, late))).toBe("succeeded");
      expect(await kept()).toEqual([{ pictureKey: pictureName && keyOf(pictureName), evidence: { objectS3Key: key } }]);
    });

    it("refuses an intimate-image report on a member whose picture was just removed", async () => {
      const late = changedAfter(a, "EventAccess", "findUnique", () => change("member", null));
      const dto = { reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE };

      expect(await outcomeOf(reportsOn(late).reportMember(eventId, memberId, reporterId, dto))).toBeInstanceOf(
        BadRequestException,
      );
      expect(await kept()).toEqual([]);
    });

    it.each(["photo", "member", "event"])(
      "makes a change of the image of a %s wait until it is saved",
      async (target) => {
        let reportsSeen = -1;
        let changed: Promise<unknown> = Promise.resolve();
        const midway = changedAfter(a, "Report", "createManyAndReturn", async () => {
          changed = change(target, keyOf("new")).then(async () => {
            reportsSeen = await b.report.count({ where: { eventId } });
          });
          await untilOneWaits(a);
        });

        expect(await outcomeOf(file(target, midway))).toBe("succeeded");
        await changed;
        expect(reportsSeen).toBe(1);
      },
    );

    it.each(["photo", "member"])("sent twice, waits for Everglow removing the image of a %s", async (target) => {
      let removed: Promise<unknown> = Promise.resolve();
      // Both were sent at once: this one has read what it needs before the other is saved.
      const late = changedAfter(a, "EventAccess", "findUnique", async () => {
        const { id } = await file(target, b, ReportReason.SPAM);
        await new Promise<void>((resolve) => {
          const removing = changedAfter(b, "Report", "updateManyAndReturn", () => {
            resolve();
            return untilOneWaits(b);
          });
          removed = outcomeOf(reportsOn(removing).resolveAsPlatform(id, moderatorId, "REMOVE_PHOTO")).finally(resolve);
        });
      });

      const answer = await outcomeOf(file(target, late, ReportReason.SPAM));

      expect(await removed).toBe("succeeded");
      // The photo is gone. A person can be reported again, without the picture.
      if (target === "photo") expect(answer).toBeInstanceOf(NotFoundException);
      else expect(answer).toBe("succeeded");
    });

    it.each(["before", "while"])("follows a kept photo that moves %s the report is saved", async (when) => {
      const from = `photos/${memberId}/${eventId}/${photoId}`;
      await a.photo.update({ where: { id: photoId }, data: { s3Key: from } });
      const outbox = new AccountDeletionOutboxService(
        b as never,
        {} as never,
        { ...s3, headObject: () => Promise.resolve({ exists: false }) } as never,
        { get: () => false } as never,
        quietLogger() as never,
      );
      await b.$transaction((tx) => outbox.enqueueRekey(tx, memberId, [{ id: photoId, eventId, s3Key: from }]));
      let moved: Promise<{ done: number }> = Promise.resolve({ done: 0 });
      const late =
        when === "before"
          ? changedAfter(a, "Report", "findFirst", () => (moved = outbox.drain({ userId: memberId })))
          : changedAfter(a, "Report", "createManyAndReturn", async () => {
              moved = outbox.drain({ userId: memberId });
              await untilOneWaits(a);
            });

      expect(await outcomeOf(file("photo", late))).toBe("succeeded");
      expect((await moved).done).toBe(1);

      const { s3Key: to } = await a.photo.findUniqueOrThrow({ where: { id: photoId } });
      expect(to).not.toBe(from);
      expect(await kept()).toEqual([{ pictureKey: "", evidence: { objectS3Key: to } }]);
    });
  });

  describe("the daily limit on reports", () => {
    const limit = 3;
    const limited = { getOrThrow: () => limit };
    const spam = { reason: ReportReason.SPAM };
    const newPhotos = (count: number) =>
      Promise.all(Array.from({ length: count }, () => createPhoto(a, eventId, memberId)));
    const reportAll = (photoIds: string[], callerId = reporterId) =>
      Promise.all(
        photoIds.map((photoId, index) =>
          outcomeOf(reportsOn(index % 2 ? a : b, limited).reportPhoto(photoId, callerId, spam)),
        ),
      );
    const filed = (callerId = reporterId) => a.report.count({ where: { eventId, reporterId: callerId } });

    it("lets through exactly the limit of many reports sent at once, and saves nothing of the others", async () => {
      const outcomes = await reportAll(await newPhotos(8));

      expect(outcomes.filter((outcome) => outcome === "succeeded")).toHaveLength(limit);
      expect(outcomes.filter((outcome) => outcome === "REPORT_DAILY_LIMIT_REACHED")).toHaveLength(8 - limit);
      expect(await filed()).toBe(limit);
      expect(await a.reportEvidence.count({ where: { report: { eventId } } })).toBe(limit);
    });

    it("counts one photo reported many times at once as one report", async () => {
      const [photoId, ...others] = await newPhotos(limit);

      expect(await reportAll(Array.from({ length: 6 }, () => photoId))).toEqual(Array(6).fill("succeeded"));
      expect(await reportAll(others)).toEqual(Array(limit - 1).fill("succeeded"));
      expect(await filed()).toBe(limit);
    });

    it("still answers a repeat, and takes a child-safety report, once the limit is used up", async () => {
      const [another, ...photoIds] = await newPhotos(limit + 1);
      await reportAll(photoIds);
      const reports = reportsOn(a, limited);

      expect(await reportAll([another])).toEqual(["REPORT_DAILY_LIMIT_REACHED"]);
      const repeat = await reports.reportEvent(eventId, reporterId, { reason: ReportReason.CHILD_SAFETY });
      expect(await reports.reportEvent(eventId, reporterId, spam)).toMatchObject({ id: repeat.id });
      expect(await reportAll(photoIds)).toEqual(Array(limit).fill("succeeded"));
      expect(await outcomeOf(reports.reportPhoto(another, reporterId, { reason: ReportReason.CHILD_SAFETY }))).toBe(
        "succeeded",
      );
    });

    it("leaves out child-safety reports, reports from over a day ago, other events and other members", async () => {
      const otherEventId = await createEvent(a);
      eventIds.push(otherEventId);
      const old = { createdAt: new Date(Date.now() - DAY_MS - 60_000), status: ReportStatus.OPEN };
      const photoIds = await newPhotos(limit + 1);
      for (const photoId of await newPhotos(limit)) {
        await newReport({ targetType: "PHOTO", photoId, reason: ReportReason.CHILD_SAFETY, queue: "PLATFORM" });
      }
      for (const photoId of await newPhotos(limit)) await newReport({ targetType: "PHOTO", photoId, ...old });
      for (let index = 0; index < limit; index++) {
        await newReport({ eventId: otherEventId, reportedUserId: await createUser(a, SUB_PREFIX) });
      }
      const secondReporter = await newMember(AccessLevel.PARTICIPANT);

      expect((await reportAll(photoIds)).filter((outcome) => outcome === "succeeded")).toHaveLength(limit);
      expect(await reportAll(photoIds.slice(0, 1), secondReporter)).toEqual(["succeeded"]);
    });
  });

  describe("two verdicts on one photo at once", () => {
    const pause = () => new Promise((resolve) => setTimeout(resolve, 200));
    /** Holds each verdict after it closed its own report, so both hold one the other wants. */
    const slow = (client: PrismaClient) => changedAfter(client, "Report", "updateManyAndReturn", pause);

    it.each<[string, (first: string, second: string) => Promise<unknown>[]]>([
      [
        "by two organizers",
        (first, second) => [
          reportsOn(slow(a)).resolveReport(first, organizerId, "REMOVE_PHOTO"),
          reportsOn(slow(b)).resolveReport(second, organizerId, "REMOVE_PHOTO"),
        ],
      ],
      [
        "by two moderators",
        (first, second) => [
          reportsOn(slow(a)).resolveAsPlatform(first, moderatorId, "REMOVE_PHOTO"),
          reportsOn(slow(b)).resolveAsPlatform(second, moderatorId, "REMOVE_PHOTO"),
        ],
      ],
      [
        "by an organizer and a moderator",
        (first, second) => [
          reportsOn(slow(a)).resolveReport(first, organizerId, "REMOVE_PHOTO"),
          reportsOn(slow(b)).resolveAsPlatform(second, moderatorId, "REMOVE_PHOTO"),
        ],
      ],
    ])("%s: one wins, the other hears REPORT_ALREADY_RESOLVED", async (_, verdicts) => {
      const photoId = await createPhoto(a, eventId, memberId);
      const onPhoto = { targetType: "PHOTO" as const, photoId };
      const first = await newReport(onPhoto);
      const second = await newReport({ ...onPhoto, reporterId: await newMember(AccessLevel.PARTICIPANT) });

      const outcomes = await Promise.all(verdicts(first, second).map(outcomeOf));

      expect(outcomes.sort()).toEqual(["REPORT_ALREADY_RESOLVED", "succeeded"]);
    });
  });

  it("lets an event be deleted while someone reports one of its photos", async () => {
    const photoId = await createPhoto(a, eventId, memberId);
    const reporter = await newMember(AccessLevel.PARTICIPANT);
    let filed: Promise<unknown> = Promise.resolve();

    const deleted = a.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Event" WHERE "id" = ${eventId}::uuid FOR UPDATE`;
      filed = outcomeOf(reportsOn(b).reportPhoto(photoId, reporter, { reason: ReportReason.OTHER }));
      await untilOneWaits(a);
      await tx.event.delete({ where: { id: eventId } });
    });

    expect(await outcomeOf(deleted)).toBe("succeeded");
    expect(await filed).toBeInstanceOf(NotFoundException);
  });

  it("lets the platform delete an event while someone files the same report on one of its photos twice", async () => {
    const photoId = await createPhoto(a, eventId, memberId);
    let deleted: Promise<unknown> = Promise.resolve();
    // The first is saved, and the delete closes it, once the second has been checked.
    const second = changedAfter(b, "Report", "findFirst", async () => {
      await newReport({ targetType: "PHOTO", photoId });
      await new Promise<void>((closed) => {
        const deleting = changedAfter(a, "Report", "updateManyAndReturn", async () => {
          closed();
          await untilOneWaits(b);
        });
        deleted = outcomeOf(enforcementOn(deleting).deleteEvent(eventId, moderatorId));
      });
    });

    const filed = await outcomeOf(reportsOn(second).reportPhoto(photoId, reporterId, { reason: ReportReason.OTHER }));

    expect(await deleted).toBe("succeeded");
    expect(filed).toBeInstanceOf(NotFoundException);
  });

  it("keeps a copy of a removed cover for a report filed while the first one's is made", async () => {
    const coverS3Key = `event-covers/${eventId}/db-test`;
    await a.event.update({ where: { id: eventId }, data: { coverS3Key } });
    const file = async (reporter: string) => {
      const report = await reportsOn(b).reportEvent(eventId, reporter, { reason: ReportReason.OTHER });
      reportIds.push(report.id);
    };
    await file(reporterId);
    s3.copyObject.mockImplementationOnce(async () => {
      await file(memberId);
      return { sha256: null };
    });

    await enforcementOn(a).removeCover(eventId, moderatorId, coverVersionOf(coverS3Key)!);

    expect(s3.deleteObject).toHaveBeenCalledWith(coverS3Key);
    expect(await a.report.count({ where: { eventId } })).toBe(2);
    // None points at the deleted cover without a copy of it.
    expect(await a.reportEvidence.count({ where: { objectS3Key: coverS3Key, evidenceS3Key: null } })).toBe(0);
    expect(await a.reportEvidence.count({ where: { objectS3Key: coverS3Key } })).toBe(1);
  });

  describe.each(["photo", "member"] as const)(
    "dismissing the reports on a %s while someone files another",
    (target) => {
      const pause = () => new Promise((resolve) => setTimeout(resolve, 300));
      let first: string;
      let shown: ShownBeforeDismissalDto;
      let file: (prisma: unknown) => Promise<unknown>;

      beforeEach(async () => {
        const photoId = target === "photo" ? await createPhoto(a, eventId, memberId) : null;
        const filedAt = new Date(Date.now() - 3_600_000);
        first = await newReport({ targetType: photoId ? "PHOTO" : "MEMBER", photoId, createdAt: filedAt });
        shown = { loss: { photos: 0, event: false }, newestTargetReportAt: filedAt };
        const another = await newMember(AccessLevel.PARTICIPANT);
        const dto = { reason: ReportReason.OTHER };
        file = async (prisma) => {
          const report = photoId
            ? await reportsOn(prisma).reportPhoto(photoId, another, dto)
            : await reportsOn(prisma).reportMember(eventId, memberId, another, dto);
          reportIds.push(report.id);
          return report;
        };
      });
      const dismissOn = (prisma: unknown) =>
        outcomeOf(reportsOn(prisma).resolveAsPlatform(first, moderatorId, "DISMISS", undefined, shown));
      const statuses = async () =>
        (await a.report.findMany({ where: { eventId }, orderBy: { createdAt: "asc" }, select: { status: true } })).map(
          ({ status }) => status,
        );

      it("waits for one that isn't saved yet, and is refused then", async () => {
        let dismissed: Promise<unknown> | undefined;
        await file(
          changedAfter(a, "Report", "createManyAndReturn", () => {
            dismissed = dismissOn(b);
            return pause();
          }),
        );

        expect(await dismissed).toBe("CHANGED_SINCE_SHOWN");
        expect(await statuses()).toEqual(["OPEN", "OPEN"]);
      });

      it("leaves one open that comes once it has checked", async () => {
        let filed: Promise<unknown> | undefined;
        const dismissed = await dismissOn(
          changedAfter(a, "Report", "updateManyAndReturn", () => {
            filed = file(b);
            return pause();
          }),
        );

        expect(dismissed).toBe("succeeded");
        await filed;
        expect(await statuses()).toEqual(["DISMISSED", "OPEN"]);
      });
    },
  );

  describe("a verdict at the same time as another change to the same reports", () => {
    const pause = () => new Promise((resolve) => setTimeout(resolve, 200));
    const verdictOn = (reportId: string, action: "REMOVE_PHOTO" | "DISMISS") =>
      outcomeOf(
        reportsOn(changedAfter(a, "Report", "updateManyAndReturn", pause)).resolveAsPlatform(
          reportId,
          moderatorId,
          action,
        ),
      );
    /** Starts once the verdict has closed its own report and is about to close the others. */
    const meanwhile = async (change: () => Promise<unknown>) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return outcomeOf(change());
    };
    const eventsOn = (prisma: unknown) =>
      new EventsService(
        prisma as never,
        new AbilityFactory(prisma as never),
        { purgeObjects: jest.fn() } as never,
        {} as never,
        {} as never,
        {} as never,
        { kick: jest.fn() } as never,
        { kick: jest.fn() } as never,
        quietLogger() as never,
      );

    const deleteAccount = async () => {
      await b.user.update({ where: { id: memberId }, data: { deletionStartedAt: new Date() } });
      const prep = new AccountDeletionPrepService(
        b as never,
        new AccountDeletionOutboxService(b as never, {} as never, {} as never, {} as never, quietLogger() as never),
        quietLogger() as never,
      );
      await prep.prepareRelatedData(memberId, AccountDeletionPhotoPolicy.DELETE);
    };

    it.each<[string, (photoId: string) => Promise<unknown>]>([
      ["the photo being deleted", (photoId) => photosOn(b).deletePhoto(photoId, organizerId)],
      ["its uploader being removed", () => eventsOn(b).removeUserFromEvent(eventId, organizerId, memberId, "DELETE")],
      ["its uploader leaving with their photos", () => eventsOn(b).leaveEvent(eventId, memberId, "DELETE")],
      ["its uploader's account being deleted with their photos", () => deleteAccount()],
      ["the platform deleting the event", () => enforcementOn(b).deleteEvent(eventId, moderatorId)],
    ])("ends without an error next to %s", async (_, change) => {
      const photoId = await createPhoto(a, eventId, memberId);
      const onPhoto = { targetType: "PHOTO" as const, photoId };
      await newReport(onPhoto);
      const second = await newReport({ ...onPhoto, reporterId: await newMember(AccessLevel.PARTICIPANT) });

      const [verdict, other] = await Promise.all([verdictOn(second, "REMOVE_PHOTO"), meanwhile(() => change(photoId))]);

      expect(verdict).toBe("succeeded");
      // The photo is gone by then: a delete of it says so.
      if (other !== "succeeded") expect(other).toBeInstanceOf(NotFoundException);
      expect(await a.report.count({ where: { id: { in: reportIds }, status: ReportStatus.OPEN } })).toBe(0);
    });

    it("ends without an error next to the reported member's account being suspended", async () => {
      await newReport({});
      const second = await newReport({ reporterId: await newMember(AccessLevel.PARTICIPANT) });

      const outcomes = await Promise.all([
        verdictOn(second, "DISMISS"),
        meanwhile(() => enforcementOn(b).suspendUser(memberId, moderatorId)),
      ]);

      expect(outcomes).toEqual(["succeeded", "succeeded"]);
    });

    it("ends without an error next to the photo being removed as an identical copy", async () => {
      const sha256 = randomBytes(32).toString("hex");
      const photoId = await createPhoto(a, eventId, memberId, { sha256 });
      const onPhoto = { targetType: "PHOTO" as const, photoId };
      await newReport(onPhoto);
      const second = await newReport({ ...onPhoto, reporterId: await newMember(AccessLevel.PARTICIPANT) });
      const removedImage = await newReport({
        targetType: "PHOTO",
        reportedUserId: null,
        reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
        queue: "PLATFORM",
        status: ReportStatus.ACTIONED,
        closedReason: "PHOTO_REMOVED",
        closedByRole: "PLATFORM",
        resolvedAt: new Date(),
      });
      await a.reportEvidence.create({ data: { reportId: removedImage, sha256 } });

      const outcomes = await Promise.all([
        verdictOn(second, "REMOVE_PHOTO"),
        meanwhile(() => copiesOn(b).removeCopies([removedImage])),
      ]);

      expect(outcomes).toEqual(["succeeded", "succeeded"]);
      expect(await a.photo.count({ where: { id: photoId } })).toBe(0);
    });

    it("ends without an error next to the event's gallery closing", async () => {
      await a.event.update({ where: { id: eventId }, data: { galleryClosesAt: new Date(Date.now() - 1000) } });
      const photoId = await createPhoto(a, eventId, memberId);
      const onPhoto = { targetType: "PHOTO" as const, photoId };
      await newReport(onPhoto);
      const second = await newReport({ ...onPhoto, reporterId: await newMember(AccessLevel.PARTICIPANT) });
      const galleryClose = new GalleryCloseService(
        b as never,
        { purgeObjects: jest.fn() } as never,
        new EventPlanService(b as never),
        { getOrThrow: () => 100 } as never,
        quietLogger() as never,
      );
      const close = async () => {
        const { failed } = await galleryClose.closeDueGalleries();
        if (failed > 0) throw new Error("The close failed");
      };

      const outcomes = await Promise.all([verdictOn(second, "REMOVE_PHOTO"), meanwhile(close)]);

      expect(outcomes).toEqual(["succeeded", "succeeded"]);
    });

    it.each<[string, Partial<Prisma.ReportUncheckedCreateInput>]>([
      ["moving timed-out reports", {}],
      ["announcing overdue reports", { queue: "PLATFORM", escalatedAt: new Date(Date.now() - 2 * DAY_MS) }],
      [
        "announcing removal deadlines",
        { queue: "PLATFORM", escalatedAt: new Date(), removalDueAt: new Date(Date.now() + 60_000) },
      ],
    ])("ends without an error next to the hourly check %s", async (_, data) => {
      const photoId = await createPhoto(a, eventId, memberId);
      const due = { targetType: "PHOTO" as const, photoId, createdAt: new Date(Date.now() - 2 * DAY_MS), ...data };
      await newReport(due);
      const second = await newReport({ ...due, reporterId: await newMember(AccessLevel.PARTICIPANT) });

      const outcomes = await Promise.all([
        verdictOn(second, "REMOVE_PHOTO"),
        meanwhile(() => reportsOn(b).reportStaleReports()),
      ]);

      expect(outcomes).toEqual(["succeeded", "succeeded"]);
    });

    type Shown = Awaited<ReturnType<typeof eventAsShown>>;
    it.each<[string, (service: PlatformEnforcementService, shown: Shown) => Promise<unknown>]>([
      ["suspending", (service) => service.suspendEvent(eventId, moderatorId)],
      ["restoring", (service, shown) => service.restoreEvent(eventId, moderatorId, shown)],
    ])("ends without an error next to another moderator %s the event", async (_, change) => {
      await a.event.update({ where: { id: eventId }, data: { underReviewAt: new Date() } });
      const reportId = await newReport({ targetType: "EVENT", reportedUserId: null, queue: "PLATFORM" });
      const shown = await eventAsShown(b, eventId, "RESTORE");

      const [verdict, changed] = await Promise.all([
        verdictOn(reportId, "DISMISS"),
        meanwhile(() => change(enforcementOn(b), shown)),
      ]);

      expect(verdict).toBe("succeeded");
      // The dismissal ended the review, so a restore after it finds another event than its page showed.
      expect(["succeeded", "CHANGED_SINCE_SHOWN"]).toContain(changed);
    });
  });

  describe("deleting someone else's photo while the platform steps in", () => {
    const suspend = () => enforcementOn(b).suspendEvent(eventId, moderatorId);
    const review = () => b.event.update({ where: { id: eventId }, data: { underReviewAt: new Date() } });

    it.each<[string, () => Promise<unknown>, string]>([
      ["suspends the event", suspend, "EVENT_SUSPENDED"],
      ["reviews the event", review, "EVENT_UNDER_REVIEW"],
    ])("is refused, with the photo still there, when it %s first", async (_, act, code) => {
      const photoId = await createPhoto(a, eventId, memberId);
      const late = photosOn(changedAfter(a, "Photo", "findUnique", act));

      expect(await outcomeOf(late.deletePhoto(photoId, organizerId))).toBe(code);
      expect(photoS3.deleteObjects).not.toHaveBeenCalled();
      expect(await a.photo.count({ where: { id: photoId } })).toBe(1);
    });

    it("is a 404, with the photo still there, when the gallery closes first", async () => {
      const photoId = await createPhoto(a, eventId, memberId);
      const close = () =>
        b.event.update({ where: { id: eventId }, data: { galleryClosesAt: new Date(Date.now() - 1000) } });
      const late = photosOn(changedAfter(a, "Photo", "findUnique", close));

      expect(await outcomeOf(late.deletePhoto(photoId, organizerId))).toBeInstanceOf(NotFoundException);
      expect(photoS3.deleteObjects).not.toHaveBeenCalled();
      expect(await a.photo.count({ where: { id: photoId } })).toBe(1);
    });

    it("lets it in while storage deletes the object", async () => {
      const photoId = await createPhoto(a, eventId, memberId);
      photoS3.deleteObjects.mockImplementationOnce(async (keys) => {
        expect(await Promise.race([suspend().then(() => "suspended"), untilOneWaits(a).then(() => "waits")])).toBe(
          "suspended",
        );
        return { deleted: keys, failed: [] };
      });

      expect(await outcomeOf(photosOn(a).deletePhoto(photoId, organizerId))).toBe("succeeded");
      expect((await a.event.findUniqueOrThrow({ where: { id: eventId } })).suspendedAt).not.toBeNull();
    });

    it("leaves an uploader free to delete their own photo", async () => {
      const photoId = await createPhoto(a, eventId, memberId);
      const late = photosOn(changedAfter(a, "Photo", "findUnique", suspend));

      expect(await outcomeOf(late.deletePhoto(photoId, memberId))).toBe("succeeded");
    });

    it("leaves them free to after the suspended event's gallery closed as well, which keeps its photos", async () => {
      const photoId = await createPhoto(a, eventId, memberId);
      await a.event.update({
        where: { id: eventId },
        data: { suspendedAt: new Date(), galleryClosesAt: new Date(), galleryClosedAt: new Date() },
      });

      expect(await outcomeOf(photosOn(a).deletePhoto(photoId, memberId))).toBe("succeeded");
      expect(await a.photo.count({ where: { id: photoId } })).toBe(0);
    });
  });

  describe("deleting a photo while someone reports it", () => {
    const report = (photoId: string, reason: ReportReason) => reportsOn(b).reportPhoto(photoId, reporterId, { reason });

    /** The report that stayed open, and whether its copy was made before the file went. */
    const expectCopyFirst = async () => {
      const report = await a.report.findFirstOrThrow({ where: { eventId }, include: { evidence: true } });
      expect([report.status, report.queue]).toEqual(["OPEN", "PLATFORM"]);
      expect(report.evidence?.evidenceS3Key).not.toBeNull();
      expect(s3.copyObject.mock.invocationCallOrder[0]).toBeLessThan(photoS3.deleteObjects.mock.invocationCallOrder[0]);
    };

    it.each([
      ["its uploader", ReportReason.CHILD_SAFETY],
      ["its uploader", ReportReason.NUDITY_OR_SEXUAL],
      ["an organizer", ReportReason.CHILD_SAFETY],
    ])("waits for a report being saved, and copies the photo first, when %s deletes it (%s)", async (who, reason) => {
      const photoId = await createPhoto(a, eventId, memberId);
      let deleted: Promise<unknown> = Promise.resolve();
      const reports = reportsOn(
        changedAfter(b, "Report", "createManyAndReturn", async () => {
          deleted = outcomeOf(photosOn(a).deletePhoto(photoId, who === "its uploader" ? memberId : organizerId));
          await untilOneWaits(b);
        }),
      );

      await reports.reportPhoto(photoId, reporterId, { reason });

      expect(await deleted).toBe("succeeded");
      await expectCopyFirst();
    });

    it.each([ReportReason.CHILD_SAFETY, ReportReason.NUDITY_OR_SEXUAL])(
      "answers a report (%s) that comes once the photo is deleted that there is none, whatever storage does",
      async (reason) => {
        const photoId = await createPhoto(a, eventId, memberId);
        const late = photosOn(
          changedAfter(a, "ReportEvidence", "findMany", async () => {
            expect(await outcomeOf(report(photoId, reason))).toBeInstanceOf(NotFoundException);
          }),
        );

        expect(await outcomeOf(late.deletePhoto(photoId, memberId))).toBe("succeeded");
        expect(await a.report.count({ where: { eventId } })).toBe(0);
      },
    );

    it("holds no transaction, so no lock and no connection, while it copies and deletes the file", async () => {
      const photoId = await createPhoto(a, eventId, memberId);
      await report(photoId, ReportReason.CHILD_SAFETY);
      const open: unknown[] = [];
      const look = async () =>
        open.push(
          ...(await b.$queryRaw<unknown[]>`
            SELECT "pid" FROM pg_stat_activity
            WHERE "datname" = current_database() AND "pid" <> pg_backend_pid() AND "xact_start" IS NOT NULL
              AND "backend_type" = 'client backend'`),
        );
      s3.copyObject.mockImplementationOnce(async () => {
        await look();
        return { sha256: null };
      });
      photoS3.deleteObjects.mockImplementationOnce(async (keys) => {
        await look();
        return { deleted: keys, failed: [] };
      });

      await photosOn(a).deletePhoto(photoId, memberId);

      expect(s3.copyObject).toHaveBeenCalled();
      expect(photoS3.deleteObjects).toHaveBeenCalled();
      expect(open).toEqual([]);
    });

    describe("when something fails once the row is gone", () => {
      const registry = { register: jest.fn() };
      /** What the orphan reconciler would keep of the photo's file and its two smaller ones. */
      const keptByReconciler = async (key: string) => {
        const { thumb, large } = buildPhotoDerivativeS3Keys(key);
        const sources = [PhotoOrphanSource, PhotoDerivativeOrphanSource].map(
          (Source) => new Source(a as never, registry as never, evidenceOn(a)),
        );
        return [
          ...(await sources[0].findReferencedKeys([key])),
          ...(await sources[1].findReferencedKeys([thumb, large])),
        ];
      };
      const reportedPhoto = async () => {
        const photoId = await createPhoto(a, eventId, memberId);
        await report(photoId, ReportReason.CHILD_SAFETY);
        const { s3Key } = await a.photo.findUniqueOrThrow({ where: { id: photoId } });
        const { thumb, large } = buildPhotoDerivativeS3Keys(s3Key);
        return { photoId, s3Key, files: [s3Key, thumb, large] };
      };
      const evidence = () => a.reportEvidence.findFirstOrThrow({ where: { report: { eventId } } });

      it("keeps the file until the daily job has made the copy", async () => {
        const { photoId, s3Key, files } = await reportedPhoto();
        s3.copyObject.mockRejectedValueOnce(new Error("s3 down"));

        expect(await outcomeOf(photosOn(a).deletePhoto(photoId, memberId))).toBe("succeeded");

        expect(await a.photo.count({ where: { id: photoId } })).toBe(0);
        expect(photoS3.deleteObjects).not.toHaveBeenCalled();
        expect((await evidence()).evidenceS3Key).toBeNull();
        expect(await keptByReconciler(s3Key)).toEqual(files);

        await evidenceOn(a).runEvidenceJob();

        expect((await evidence()).evidenceS3Key).not.toBeNull();
        expect(await keptByReconciler(s3Key)).toEqual([]);
      });

      it("keeps the file of a reported photo when the API stops before the copy", async () => {
        const { photoId, s3Key, files } = await reportedPhoto();
        const photos = photosOn(a);
        (photos as unknown as { photoPurgeService: unknown }).photoPurgeService = {
          purgeObjects: () => Promise.reject(new Error("stopped")),
        };

        expect(await outcomeOf(photos.deletePhoto(photoId, memberId))).toBeInstanceOf(Error);

        expect(await a.photo.count({ where: { id: photoId } })).toBe(0);
        expect(photoS3.deleteObjects).not.toHaveBeenCalled();
        expect(await keptByReconciler(s3Key)).toEqual(files);
      });
    });
  });

  describe("an organizer removing a reported member with their photos while the event changes", () => {
    const removeAfter = async (change: object) => {
      const photoId = await createPhoto(a, eventId, memberId);
      const onPhoto = await newReport({ targetType: "PHOTO", photoId });
      const aboutMember = await newReport();
      const late = reportsOn(
        changedAfter(a, "Report", "findUnique", () => b.event.update({ where: { id: eventId }, data: change })),
      );
      const outcome = await outcomeOf(late.resolveReport(aboutMember, organizerId, "REMOVE_MEMBER", "DELETE"));
      const open = await a.report.findMany({ where: { eventId, status: ReportStatus.OPEN }, select: { id: true } });
      return {
        outcome,
        photos: await a.photo.count({ where: { id: photoId } }),
        members: await a.eventAccess.count({ where: { eventId, userId: memberId } }),
        open: {
          onPhoto: open.some(({ id }) => id === onPhoto),
          aboutMember: open.some(({ id }) => id === aboutMember),
        },
      };
    };

    it("changes nothing when a review started first", async () => {
      expect(await removeAfter({ underReviewAt: new Date() })).toEqual({
        outcome: "EVENT_UNDER_REVIEW",
        photos: 1,
        members: 1,
        open: { onPhoto: true, aboutMember: true },
      });
    });

    it("keeps the photo and the report on it when the gallery closed first", async () => {
      expect(await removeAfter({ galleryClosesAt: new Date(Date.now() - 1000) })).toEqual({
        outcome: "succeeded",
        photos: 1,
        members: 0,
        open: { onPhoto: true, aboutMember: false },
      });
    });
  });

  it.each<[string, (service: ReportsService, reportId: string) => Promise<unknown>]>([
    ["organizer", (service, reportId) => service.resolveReport(reportId, organizerId, "REMOVE_MEMBER")],
    ["moderator", (service, reportId) => service.resolveAsPlatform(reportId, moderatorId, "REMOVE_MEMBER")],
  ])("answers REPORTED_MEMBER_GONE to the %s removing a member whose account was just deleted", async (_, remove) => {
    const photoId = await createPhoto(a, eventId, memberId);
    const reportId = await newReport({ targetType: "PHOTO", photoId });
    const late = reportsOn(changedAfter(a, "Photo", "findUnique", () => b.user.delete({ where: { id: memberId } })));

    expect(await outcomeOf(remove(late, reportId))).toBe("REPORTED_MEMBER_GONE");
    expect((await a.report.findUniqueOrThrow({ where: { id: reportId } })).status).toBe(ReportStatus.OPEN);
  });

  it.each<[string, (service: ReportsService, reportId: string) => Promise<unknown>]>([
    ["organizer", (service, reportId) => service.resolveReport(reportId, organizerId, "REMOVE_MEMBER")],
    ["moderator", (service, reportId) => service.resolveAsPlatform(reportId, moderatorId, "REMOVE_MEMBER")],
  ])("makes a join wait while the %s removes the same person, who had left", async (_, remove) => {
    await a.eventAccess.delete({ where: { userId_eventId: { userId: memberId, eventId } } });
    await a.user.update({ where: { id: memberId }, data: { termsAcceptedAt: new Date() } });
    await a.eventInvite.create({ data: { eventId, token: `dbtest-${eventId}`, accessLevel: AccessLevel.PARTICIPANT } });
    const events = new EventsService(
      b as never,
      new AbilityFactory(b as never),
      {} as never,
      {} as never,
      new EventPlanService(b as never),
      {} as never,
      {} as never,
      { kick: jest.fn() } as never,
      quietLogger() as never,
    );
    let joined: Promise<unknown> = Promise.resolve();
    const removing = reportsOn(
      changedAfter(a, "EventBan", "upsert", async () => {
        joined = outcomeOf(events.joinByInvitationUrl(memberId, `dbtest-${eventId}`));
        await Promise.race([joined, untilOneWaits(b)]);
      }),
    );

    expect(await outcomeOf(remove(removing, await newReport()))).toBe("succeeded");
    expect(await joined).toBe("REMOVED_FROM_EVENT");
    expect(await a.eventAccess.count({ where: { eventId, userId: memberId } })).toBe(0);
  });

  it("lets two organizers remove the same member at once", async () => {
    const reports = [await newReport(), await newReport({ reporterId: await newMember(AccessLevel.PARTICIPANT) })];
    const outcomes = await Promise.all([
      outcomeOf(reportsOn(a).resolveReport(reports[0], organizerId, "REMOVE_MEMBER")),
      outcomeOf(reportsOn(b).resolveReport(reports[1], organizerId, "REMOVE_MEMBER")),
    ]);

    expect(outcomes.sort()).toEqual(["REPORT_ALREADY_RESOLVED", "succeeded"]);
  });

  describe("blocking", () => {
    it("answers 404 when the account was just deleted", async () => {
      const late = new BlocksService(
        changedAfter(a, "EventAccess", "findFirst", () => b.user.delete({ where: { id: memberId } })) as never,
        quietLogger() as never,
      );

      expect(await outcomeOf(late.blockUser(reporterId, memberId))).toBeInstanceOf(NotFoundException);
    });

    it("succeeds when the block is lifted again right after it was made", async () => {
      const late = new BlocksService(
        changedAfter(a, "UserBlock", "createMany", () =>
          Promise.race([
            b.userBlock.deleteMany({ where: { blockerId: reporterId } }),
            new Promise((r) => setTimeout(r, 200)),
          ]),
        ) as never,
        quietLogger() as never,
      );

      expect(await outcomeOf(late.blockUser(reporterId, memberId))).toBe("succeeded");
    });
  });

  describe("lifting a review", () => {
    const review = (underReviewAt: Date | null) => b.event.update({ where: { id: eventId }, data: { underReviewAt } });
    const shown = () => eventAsShown(b, eventId, "END_REVIEW");

    it("answers 404 when the event was just deleted", async () => {
      await review(new Date());
      const page = await shown();
      await b.event.delete({ where: { id: eventId } });

      expect(await outcomeOf(platformOn(a).liftReview(eventId, moderatorId, page))).toBeInstanceOf(NotFoundException);
    });

    it("leaves a review that started after the moderator looked", async () => {
      await review(new Date(Date.now() - DAY_MS));
      const page = await shown();
      const newer = new Date();
      await review(newer);

      expect(await outcomeOf(platformOn(a).liftReview(eventId, moderatorId, page))).toBe("CHANGED_SINCE_SHOWN");
      expect((await a.event.findUniqueOrThrow({ where: { id: eventId } })).underReviewAt).toEqual(newer);
    });
  });

  it("answers 404 to the platform deleting an event that another request is deleting", async () => {
    let platform!: Promise<unknown>;
    // Deleted but not committed until later: the platform's delete finds the event and has to wait for it.
    await b.$transaction(async (tx) => {
      await tx.event.delete({ where: { id: eventId } });
      platform = outcomeOf(enforcementOn(a).deleteEvent(eventId, moderatorId));
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect(await platform).toBeInstanceOf(NotFoundException);
  });

  describe("suspending an account that was just deleted", () => {
    const deletedAfterRead = () =>
      enforcementOn(changedAfter(a, "User", "findUnique", () => b.user.delete({ where: { id: memberId } })));

    it("answers 404", async () => {
      expect(await outcomeOf(deletedAfterRead().suspendUser(memberId, moderatorId))).toBeInstanceOf(NotFoundException);
    });

    it("lifts the suspension its tombstone carries", async () => {
      await a.user.update({ where: { id: memberId }, data: { suspendedAt: new Date() } });
      const providerSubHash = "f".repeat(64);
      const shown = await accountAsShown(a, memberId);
      await b.$transaction([
        b.deletedProviderSub.create({
          // The deletion keeps the time of the suspension.
          data: { providerSubHash, formerUserId: memberId, ...shown },
        }),
        b.user.delete({ where: { id: memberId } }),
      ]);

      try {
        expect(await outcomeOf(enforcementOn(a).unsuspendUser(memberId, moderatorId, shown))).toBe("succeeded");
        const tombstone = await a.deletedProviderSub.findUniqueOrThrow({ where: { providerSubHash } });
        expect(tombstone.suspendedAt).toBeNull();
      } finally {
        await a.deletedProviderSub.deleteMany({ where: { providerSubHash } });
      }
    });
  });

  describe("holds", () => {
    /** Runs `change` and gives it up to 200 ms: it may have to wait for a lock the request under test holds. */
    const meanwhile = (change: () => Promise<unknown>, started: Promise<unknown>[]) => () => {
      const running = outcomeOf(change());
      started.push(running);
      return Promise.race([running, new Promise((resolve) => setTimeout(resolve, 200))]);
    };
    const hold = async (service: PlatformModerationService, id: string, until: Date) =>
      service.setHold(id, moderatorId, until, ReportHoldReason.LEGAL, await reportAsShown(b, id));
    const holdOf = async (id: string) => (await a.report.findUniqueOrThrow({ where: { id } })).holdUntil;

    it.each<[string, (service: PlatformModerationService, reportId: string) => Promise<unknown>]>([
      ["shorter hold set", async (service, id) => hold(service, id, new Date(Date.now() + DAY_MS))],
      ["hold released", async (service, id) => service.releaseHold(id, moderatorId, await reportAsShown(b, id))],
    ])("keeps a year from a report to the authorities when a %s at the same time", async (_, act) => {
      const reportId = await newReport({
        queue: "PLATFORM",
        reason: ReportReason.CHILD_SAFETY,
        holdUntil: new Date(Date.now() + 2 * DAY_MS),
        holdReason: ReportHoldReason.CHILD_SAFETY,
      });
      const submittedAt = new Date();
      const started: Promise<unknown>[] = [];
      const record = () =>
        platformOn(b).recordAuthorityReport(reportId, moderatorId, "case", NEVER_REPORTED, submittedAt);
      const late = platformOn(changedAfter(a, "Report", "findUnique", meanwhile(record, started)));

      expect(await outcomeOf(act(late, reportId))).toBe("succeeded");
      expect(await started[0]).toBe("succeeded");
      expect((await holdOf(reportId))?.getTime()).toBeGreaterThanOrEqual(
        authorityPreservedUntil(submittedAt).getTime(),
      );
    });

    it("refuses a hold set while a report to the authorities is recorded: its page didn't show that", async () => {
      const reportId = await newReport({ queue: "PLATFORM", reason: ReportReason.CHILD_SAFETY });
      const until = new Date(Date.now() + 900 * DAY_MS);
      const started: Promise<unknown>[] = [];
      const page = await reportAsShown(b, reportId);
      const late = platformOn(
        changedAfter(
          a,
          "Report",
          "findUnique",
          meanwhile(() => platformOn(b).setHold(reportId, moderatorId, until, ReportHoldReason.LEGAL, page), started),
        ),
      );
      const submittedAt = new Date();

      expect(
        await outcomeOf(late.recordAuthorityReport(reportId, moderatorId, "case", NEVER_REPORTED, submittedAt)),
      ).toBe("succeeded");
      expect(await started[0]).toBe("CHANGED_SINCE_SHOWN");
      expect(await holdOf(reportId)).toEqual(authorityPreservedUntil(submittedAt));
    });

    it("keeps a report that is held just before the purge takes it", async () => {
      const reportId = await newExpiredReport();
      await a.reportEvidence.create({ data: { reportId, evidenceS3Key: `evidence/${reportId}/photo` } });
      const until = new Date(Date.now() + DAY_MS);
      const purging = changedAfter(
        a,
        "Report",
        "findMany",
        () => hold(platformOn(b), reportId, until),
        // The purge's own list; the job reads others before it.
        ({ where }) => !!where && "resolvedAt" in where,
      );

      await evidenceOn(purging).runEvidenceJob();

      expect(await holdOf(reportId)).toEqual(until);
      expect(s3.deleteObjects).not.toHaveBeenCalled();
    });

    it("answers 404 to a hold on a report that is being purged, instead of confirming it", async () => {
      const reportId = await newExpiredReport();
      await a.reportEvidence.create({ data: { reportId, evidenceS3Key: `evidence/${reportId}/photo` } });
      const started: Promise<unknown>[] = [];
      const until = new Date(Date.now() + DAY_MS);
      const page = await reportAsShown(b, reportId);
      s3.deleteObjects.mockImplementationOnce(async (keys) => {
        await meanwhile(
          () => platformOn(b).setHold(reportId, moderatorId, until, ReportHoldReason.LEGAL, page),
          started,
        )();
        return { deleted: keys, failed: [] };
      });

      await evidenceOn(a).runEvidenceJob();

      expect(started).toHaveLength(1);
      expect(await started[0]).toBeInstanceOf(NotFoundException);
      expect(await a.report.count({ where: { id: reportId } })).toBe(0);
    });

    it("never tells a moderator an intimate image's copy is held after deleting it", async () => {
      const reportId = await newReport({
        reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
        status: ReportStatus.ACTIONED,
        closedReason: "PHOTO_REMOVED",
        closedByRole: "PLATFORM",
        queue: "PLATFORM",
        resolvedAt: new Date(),
      });
      await a.reportEvidence.create({
        data: { reportId, evidenceS3Key: `evidence/${reportId}/photo`, sha256: "a".repeat(64) },
      });
      let held: Promise<{ evidence: { evidenceS3Key: string | null } | null }> | undefined;
      s3.deleteObject.mockImplementationOnce(async () => {
        held = hold(platformOn(b), reportId, new Date(Date.now() + DAY_MS));
        await Promise.race([held, new Promise((resolve) => setTimeout(resolve, 200))]);
      });

      await evidenceOn(a).discardImages([reportId]);

      expect((await held)?.evidence?.evidenceS3Key).toBeNull();
    });
  });
});
