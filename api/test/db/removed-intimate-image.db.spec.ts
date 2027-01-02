/**
 * What is left of an intimate image once the platform removed it, against a
 * real Postgres and an S3 that is a map in memory: only its hash, whichever
 * reports it had. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * holding no moderators. The evidence job looks at every report in the
 * database, so assertions only look at this suite's.
 */
import { createHash, randomUUID } from "crypto";
import {
  AccessLevel,
  PlatformRole,
  Prisma,
  ReportHoldReason,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { ReportsService } from "src/moderation/reports.service";
import {
  addMember,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  quietLogger,
  reportAsShown,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|intimate|";
const DAY_MS = 24 * 60 * 60 * 1000;
const { NON_CONSENSUAL_INTIMATE_IMAGE: INTIMATE, HARASSMENT, SPAM, VIOLENCE, CHILD_SAFETY } = ReportReason;

const hashOf = (bytes: string) => createHash("sha256").update(bytes).digest("hex");

/** S3 with its objects in memory. It refuses to copy to, or delete, a key with a part named in `refused`. */
const fakeS3 = () => {
  const objects = new Map<string, string>();
  const refused = { copyTo: new Set<string>(), delete: new Set<string>() };
  const refuse = (set: Set<string>, key: string) => {
    if ([...set].some((part) => key.includes(part))) throw new Error("s3 down");
  };
  const read = (key: string) => {
    const bytes = objects.get(key);
    if (bytes === undefined) throw new Error("NoSuchKey");
    return bytes;
  };
  const remove = (key: string) => {
    refuse(refused.delete, key);
    objects.delete(key);
  };
  return {
    objects,
    refused,
    // Async, so what they throw is a rejection.
    copyObject: jest.fn(async (from: string, to: string) => {
      refuse(refused.copyTo, to);
      objects.set(to, read(from));
      return Promise.resolve({ sha256: hashOf(read(from)) });
    }),
    headObject: jest.fn(async (key: string) => Promise.resolve({ exists: objects.has(key) })),
    sha256OfObject: jest.fn(async (key: string) => Promise.resolve(hashOf(read(key)))),
    deleteObject: jest.fn(async (key: string) => Promise.resolve(remove(key))),
    deleteObjects: jest.fn(async (keys: string[]) => {
      keys.forEach(remove);
      return Promise.resolve({ deleted: keys, failed: [] });
    }),
  };
};

describeDbSuite("removed intimate image")("a removed intimate image, against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const settings: Record<string, number> = {
    "moderation.evidenceJobBatchSize": 500,
    "moderation.reportRetentionDays": 365,
  };
  const config = { getOrThrow: (key: string) => settings[key] ?? 100 };
  const eventIds: string[] = [];
  const reportIds: string[] = [];
  let s3: ReturnType<typeof fakeS3>;
  let evidence: EvidenceService;
  let reports: ReportsService;
  let platform: PlatformModerationService;
  let moderatorId: string;
  let hostId: string;
  let guestId: string;
  let eventId: string;
  let otherEventId: string;
  /** The image, and different each time so that no case finds another's. */
  let bytes: string;

  const newEvent = async () => {
    const id = await createEvent(prisma);
    eventIds.push(id);
    await addMember(prisma, id, hostId, AccessLevel.ORGANIZER);
    await addMember(prisma, id, guestId, AccessLevel.PARTICIPANT);
    return id;
  };
  const newPhoto = async (inEvent: string) => {
    const id = await createPhoto(prisma, inEvent, hostId, { sha256: hashOf(bytes) });
    const { s3Key } = await prisma.photo.findUniqueOrThrow({ where: { id } });
    s3.objects.set(s3Key, bytes);
    return { id, s3Key };
  };
  const newReport = async (
    about: { eventId: string; photo?: { id: string | null; s3Key: string }; coverKey?: string },
    reason: ReportReason,
    data: Partial<Prisma.ReportUncheckedCreateInput> = {},
  ) => {
    const { id } = await prisma.report.create({
      data: {
        eventId: about.eventId,
        eventTitle: "Db test",
        targetType: about.photo ? ReportTargetType.PHOTO : ReportTargetType.EVENT,
        photoId: about.photo?.id,
        reportedUserId: about.photo ? hostId : null,
        queue: ReportQueue.PLATFORM,
        reason,
        evidence: { create: { objectS3Key: about.photo?.s3Key ?? about.coverKey } },
        ...data,
      },
    });
    reportIds.push(id);
    return id;
  };
  const held = (days = 30) => ({
    holdUntil: new Date(Date.now() + days * DAY_MS),
    holdReason: ReportHoldReason.LAW_ENFORCEMENT,
  });
  const closed = (daysAgo = 100) => ({
    status: ReportStatus.DISMISSED,
    resolvedAt: new Date(Date.now() - daysAgo * DAY_MS),
  });
  /** A report whose photo its uploader deleted since: only the evidence copy is left of it. */
  const newReportOfDeletedPhoto = async (
    reason: ReportReason,
    data: Partial<Prisma.ReportUncheckedCreateInput> = {},
  ) => {
    const photo = await newPhoto(otherEventId);
    const id = await newReport({ eventId: otherEventId, photo }, reason, data);
    await evidence.preserveBeforeDelete([photo.s3Key]);
    await prisma.photo.delete({ where: { id: photo.id } });
    s3.objects.delete(photo.s3Key);
    expect(copyOf(id)).toBeDefined();
    return id;
  };

  const removeAsPlatform = (reportId: string) => reports.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO");
  const copyOf = (reportId: string) => [...s3.objects.keys()].find((key) => key.startsWith(`evidence/${reportId}/`));
  /** Every object that still holds the image. */
  const stored = () => [...s3.objects].filter(([, content]) => content === bytes).map(([key]) => key);
  const evidenceOf = (reportId: string) => prisma.reportEvidence.findUniqueOrThrow({ where: { reportId } });
  const expectOnlyTheHashOf = async (...ids: string[]) => {
    for (const id of ids) {
      expect(copyOf(id)).toBeUndefined();
      expect(await evidenceOf(id)).toMatchObject({
        evidenceS3Key: null,
        objectS3Key: null,
        quarantineFailedAt: null,
        sha256: hashOf(bytes),
      });
    }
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

  beforeEach(async () => {
    s3 = fakeS3();
    bytes = `image ${randomUUID()}`;
    const copies = new IdenticalCopiesService(
      prisma as never,
      s3 as never,
      config as never,
      undefined as never,
      logger as never,
    );
    evidence = new EvidenceService(prisma as never, s3 as never, config as never, logger as never, copies);
    Object.assign(copies, { evidenceService: evidence });
    reports = new ReportsService(
      prisma as never,
      new AbilityFactory(prisma as never),
      new PhotoVisibilityService(prisma as never),
      s3 as never,
      { purgeObjects: jest.fn() } as never,
      evidence,
      {
        notify: jest.fn().mockResolvedValue(0),
        notifyPhotoRemoved: jest.fn().mockResolvedValue(0),
        kick: jest.fn(),
      } as never,
      config as never,
      logger as never,
    );
    platform = new PlatformModerationService(prisma as never, s3 as never, evidence, logger as never);
    [eventId, otherEventId] = [await newEvent(), await newEvent()];
  });

  afterEach(async () => {
    // By id: a report outlives its event. Gone before the next case's evidence job, which reads them all.
    await prisma.report.deleteMany({ where: { id: { in: reportIds.splice(0) } } });
  });

  afterAll(async () => {
    await prisma.report.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanUp(prisma, eventIds, SUB_PREFIX);
    await prisma.$disconnect();
  });

  it.each([HARASSMENT, SPAM, VIOLENCE])("leaves no copy under a %s report on the same photo", async (reason) => {
    const photo = await newPhoto(eventId);
    const other = await newReport({ eventId, photo }, reason);
    const intimate = await newReport({ eventId, photo }, INTIMATE);

    await removeAsPlatform(intimate);

    await expectOnlyTheHashOf(intimate, other);
    expect(stored()).toEqual([]);
  });

  it("leaves none under reports on the same bytes elsewhere: one closed long ago, one still open, one on a cover", async () => {
    const closedLongAgo = await newReportOfDeletedPhoto(SPAM, closed());
    const open = await newReportOfDeletedPhoto(VIOLENCE);
    const coverKey = `event-covers/${otherEventId}/${randomUUID()}`;
    s3.objects.set(coverKey, bytes);
    const aboutCover = await newReport({ eventId: otherEventId, coverKey }, SPAM);
    await evidence.preserveBeforeDelete([coverKey]);
    s3.objects.delete(coverKey);
    const intimate = await newReport({ eventId, photo: await newPhoto(eventId) }, INTIMATE);

    await removeAsPlatform(intimate);

    await expectOnlyTheHashOf(intimate, closedLongAgo, open, aboutCover);
    expect(stored()).toEqual([]);
    // They are other complaints, so the verdict doesn't answer them. Each can still be decided.
    await expect(prisma.report.count({ where: { id: { in: [open, aboutCover] }, status: "OPEN" } })).resolves.toBe(2);
    await expect(removeAsPlatform(open)).resolves.toMatchObject({ status: "ACTIONED", closedReason: "PHOTO_REMOVED" });
  });

  it("ends an open report on an identical photo elsewhere the same way: photo gone, report closed, no copy", async () => {
    const copy = await newPhoto(otherEventId);
    const onCopy = await newReport({ eventId: otherEventId, photo: copy }, SPAM);
    const intimate = await newReport({ eventId, photo: await newPhoto(eventId) }, INTIMATE);

    await removeAsPlatform(intimate);
    const linked = await prisma.report.findFirstOrThrow({ where: { eventId: otherEventId, id: { not: onCopy } } });
    reportIds.push(linked.id);

    await expect(prisma.photo.count({ where: { id: copy.id } })).resolves.toBe(0);
    await expect(prisma.report.findUnique({ where: { id: onCopy } })).resolves.toMatchObject({ status: "ACTIONED" });
    await expectOnlyTheHashOf(intimate, onCopy, linked.id);
    expect(stored()).toEqual([]);
  });

  it("leaves another image alone, also in a report about the same event", async () => {
    const otherBytes = `another image ${randomUUID()}`;
    const coverKey = `event-covers/${eventId}/${randomUUID()}`;
    s3.objects.set(coverKey, otherBytes);
    const aboutCover = await newReport({ eventId, coverKey }, SPAM);
    await evidence.preserveBeforeDelete([coverKey]);
    const intimate = await newReport({ eventId, photo: await newPhoto(eventId) }, INTIMATE);

    await removeAsPlatform(intimate);

    expect(copyOf(aboutCover)).toBeDefined();
    expect(await evidenceOf(aboutCover)).toMatchObject({ objectS3Key: coverKey, sha256: hashOf(otherBytes) });
  });

  it("lets a dismissed intimate-image report remove no copy", async () => {
    const other = await newReportOfDeletedPhoto(SPAM);
    const intimate = await newReport({ eventId, photo: await newPhoto(eventId) }, INTIMATE);

    await reports.resolveAsPlatform(intimate, moderatorId, "DISMISS");
    await evidence.runEvidenceJob();

    expect(copyOf(other)).toBeDefined();
  });

  it("keeps the copy of a child-safety report, held or not, while the others go", async () => {
    const photo = await newPhoto(eventId);
    const childSafety = await newReport({ eventId, photo }, CHILD_SAFETY, held());
    const notHeld = await newReportOfDeletedPhoto(CHILD_SAFETY, closed());
    const other = await newReport({ eventId, photo }, HARASSMENT);
    const intimate = await newReport({ eventId, photo }, INTIMATE);

    await removeAsPlatform(intimate);
    await evidence.runEvidenceJob();

    await expectOnlyTheHashOf(intimate, other);
    expect(stored().sort()).toEqual([copyOf(childSafety), copyOf(notHeld)].sort());
  });

  describe("whether the event has another cover than the reported one", () => {
    const reported = () => `event-covers/${eventId}/reported`;
    const newer = () => `event-covers/${eventId}/newer`;
    const setCover = async (coverS3Key: string | null) => {
      if (coverS3Key) s3.objects.set(coverS3Key, coverS3Key === reported() ? bytes : `another ${bytes}`);
      await prisma.event.update({ where: { id: eventId }, data: { coverS3Key } });
    };
    /** As an organizer replaces or removes it: the reported image is kept as evidence. */
    const replaceCover = async (by: string | null) => {
      await evidence.preserveBeforeDelete([reported()]);
      s3.objects.delete(reported());
      await setCover(by);
    };
    /** What GET, and the answer of PATCH, say of a report. */
    const hasAnother = async (reportId: string, callerId = moderatorId) =>
      platform.eventHasAnotherCover(await platform.getReport(reportId), callerId);
    let report: string;

    beforeEach(async () => {
      await setCover(reported());
      report = await newReport({ eventId, coverKey: reported() }, INTIMATE);
    });

    it("says so before the verdict, and after it, when the reported image is gone", async () => {
      expect(await hasAnother(report)).toBe(false);
      await replaceCover(newer());
      expect(await hasAnother(report)).toBe(true);

      await removeAsPlatform(report);

      await expectOnlyTheHashOf(report);
      expect(await hasAnother(report)).toBe(true);
      expect(await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).toMatchObject({ coverS3Key: newer() });
    });

    it("says no when the verdict removed the event's own cover, and yes once there is a new one", async () => {
      await removeAsPlatform(report);

      await expectOnlyTheHashOf(report);
      expect(await hasAnother(report)).toBe(false);
      await setCover(newer());
      expect(await hasAnother(report)).toBe(true);
    });

    it("says no when an organizer took the cover away", async () => {
      await replaceCover(null);
      expect(await hasAnother(report)).toBe(false);
      await removeAsPlatform(report);
      expect(await hasAnother(report)).toBe(false);
    });

    it("says yes for a cover that came after a report of an event without one", async () => {
      expect(await hasAnother(await newReport({ eventId }, HARASSMENT))).toBe(true);
    });

    it("doesn't know once the evidence is gone, or for a report about a photo", async () => {
      const aboutPhoto = await newReport({ eventId, photo: await newPhoto(eventId) }, HARASSMENT);
      expect(await hasAnother(aboutPhoto)).toBeNull();

      await prisma.reportEvidence.delete({ where: { reportId: report } });
      expect(await hasAnother(report)).toBeNull();
    });

    it("never says it on a report about the moderator who asks", async () => {
      await replaceCover(newer());
      await prisma.reportEvidence.update({ where: { reportId: report }, data: { subjectUserId: moderatorId } });

      expect(await hasAnother(report)).toBeNull();
      expect(await hasAnother(report, randomUUID())).toBe(true);
    });
  });

  describe("a copy saved by a hold", () => {
    it.each([HARASSMENT, INTIMATE])("goes when the hold on the %s report is released", async (reason) => {
      const photo = await newPhoto(eventId);
      const heldReport = await newReport({ eventId, photo }, reason, held());
      const other = await newReport({ eventId, photo }, HARASSMENT);
      await removeAsPlatform(await newReport({ eventId, photo }, INTIMATE));
      await expectOnlyTheHashOf(other);
      expect(stored()).toEqual([copyOf(heldReport)]);

      await platform.releaseHold(heldReport, moderatorId, await reportAsShown(prisma, heldReport));

      await expectOnlyTheHashOf(heldReport);
      expect(stored()).toEqual([]);
    });

    it("goes with the daily job after it lapsed, however long ago, and not before", async () => {
      const photo = await newPhoto(eventId);
      const heldReport = await newReport({ eventId, photo }, HARASSMENT, held(30));
      await removeAsPlatform(await newReport({ eventId, photo }, INTIMATE));

      await evidence.runEvidenceJob(new Date(Date.now() + 29 * DAY_MS));
      expect(copyOf(heldReport)).toBeDefined();

      await evidence.runEvidenceJob(new Date(Date.now() + 40 * DAY_MS));
      await expectOnlyTheHashOf(heldReport);
    });

    it("is kept when the hold comes between the verdict and the discard", async () => {
      const photo = await newPhoto(eventId);
      const other = await newReport({ eventId, photo }, HARASSMENT);
      const intimate = await newReport({ eventId, photo }, INTIMATE);
      const discard = (ids: string[]) => EvidenceService.prototype.discardImages.call(evidence, ids) as Promise<void>;
      jest.spyOn(evidence, "discardImages").mockImplementationOnce(async (ids) => {
        await platform.setHold(
          other,
          moderatorId,
          held().holdUntil,
          ReportHoldReason.LAW_ENFORCEMENT,
          await reportAsShown(prisma, other),
        );
        await discard(ids);
      });

      await removeAsPlatform(intimate);

      expect(stored()).toEqual([copyOf(other)]);
    });
  });

  describe("the daily evidence job", () => {
    it("takes the copy whose delete failed at the verdict", async () => {
      const photo = await newPhoto(eventId);
      const other = await newReport({ eventId, photo }, HARASSMENT);
      s3.refused.delete.add(other);
      await removeAsPlatform(await newReport({ eventId, photo }, INTIMATE));
      expect(stored()).toEqual([copyOf(other)]);

      s3.refused.delete.clear();
      await evidence.runEvidenceJob();

      await expectOnlyTheHashOf(other);
      expect(stored()).toEqual([]);
    });

    it("takes a copy made after the removal", async () => {
      await removeAsPlatform(await newReport({ eventId, photo: await newPhoto(eventId) }, INTIMATE));
      const madeLater = await newReportOfDeletedPhoto(SPAM);

      await evidence.runEvidenceJob();

      await expectOnlyTheHashOf(madeLater);
      expect(stored()).toEqual([]);
    });

    it("ends with nothing when S3 was down at the verdict, and copies nothing twice", async () => {
      const photo = await newPhoto(eventId);
      const other = await newReport({ eventId, photo }, HARASSMENT);
      const intimate = await newReport({ eventId, photo }, INTIMATE);
      s3.refused.copyTo.add("evidence/");
      s3.sha256OfObject.mockRejectedValueOnce(new Error("s3 down"));
      await removeAsPlatform(intimate);
      // Kept out of everyone's sight until it is hashed, which is what refuses it later.
      expect(stored()).toEqual([photo.s3Key]);

      s3.refused.copyTo.clear();
      s3.copyObject.mockClear();
      logger.error.mockClear();
      await evidence.runEvidenceJob();

      await expectOnlyTheHashOf(intimate, other);
      expect(stored()).toEqual([]);
      expect(logger.error).not.toHaveBeenCalled();
    });

    it("deletes the original too when only the other report was waiting for it", async () => {
      const photo = await newPhoto(eventId);
      const other = await newReport({ eventId, photo }, HARASSMENT);
      const intimate = await newReport({ eventId, photo }, INTIMATE);
      s3.refused.copyTo.add(other);

      await removeAsPlatform(intimate);

      await expectOnlyTheHashOf(intimate, other);
      expect(stored()).toEqual([]);
    });
  });

  it("lets an open intimate-image report on a cover be upheld after its image went with another one", async () => {
    const coverKey = `event-covers/${otherEventId}/${randomUUID()}`;
    s3.objects.set(coverKey, bytes);
    const onCover = await newReport({ eventId: otherEventId, coverKey }, INTIMATE);
    // The organizer replaced the cover since.
    await evidence.preserveBeforeDelete([coverKey]);
    s3.objects.delete(coverKey);
    await removeAsPlatform(await newReport({ eventId, photo: await newPhoto(eventId) }, INTIMATE));
    await expectOnlyTheHashOf(onCover);

    await expect(removeAsPlatform(onCover)).resolves.toMatchObject({
      status: "ACTIONED",
      closedReason: "PHOTO_REMOVED",
    });
  });

  describe("a second copy made while the first is being deleted", () => {
    /** The uploader deletes the photo too, and S3 is slow with that copy: it arrives before or after the delete. */
    const removeWhileCopying = async (order: string, onLateDelete = () => {}) => {
      const photo = await newPhoto(eventId);
      const intimate = await newReport({ eventId, photo }, INTIMATE);
      const [copy, remove] = [s3.copyObject.getMockImplementation()!, s3.deleteObject.getMockImplementation()!];
      let [onCopying, onDeleted] = [() => {}, () => {}];
      const copying = new Promise<void>((resolve) => (onCopying = resolve));
      const deleted = new Promise<void>((resolve) => (onDeleted = resolve));
      s3.copyObject.mockImplementationOnce(async (from, to) => {
        const result = await copy(from, to);
        onCopying();
        await deleted;
        if (order === "after") s3.objects.set(to, bytes);
        return result;
      });
      const uploader = evidence.preserveBeforeDelete([photo.s3Key]);
      await copying;
      s3.deleteObject.mockImplementationOnce(async (key) => {
        await remove(key);
        onDeleted();
        // Time to record its key, if nothing makes it wait.
        await Promise.race([uploader, new Promise((resolve) => setTimeout(resolve, 300))]);
        onLateDelete();
      });
      await removeAsPlatform(intimate);
      await uploader;
      return intimate;
    };

    it.each(["before", "after"])("goes at once when it reached S3 %s that", async (order) => {
      const intimate = await removeWhileCopying(order);

      await expectOnlyTheHashOf(intimate);
      expect(stored()).toEqual([]);
    });

    it("goes with the daily job when S3 couldn't delete it", async () => {
      const intimate = await removeWhileCopying("after", () => s3.refused.delete.add("evidence/"));
      expect(copyOf(intimate)).toBeDefined();
      s3.refused.delete.clear();

      await evidence.runEvidenceJob();

      await expectOnlyTheHashOf(intimate);
      expect(stored()).toEqual([]);
    });
  });

  it("lets two removals of the same image run at once", async () => {
    const intimate = await newReport({ eventId, photo: await newPhoto(eventId) }, INTIMATE);
    await removeAsPlatform(intimate);
    const left = await Promise.all([newReportOfDeletedPhoto(SPAM), newReportOfDeletedPhoto(VIOLENCE)]);

    await Promise.all([evidence.discardImages([intimate]), evidence.discardImages(left), evidence.runEvidenceJob()]);

    await expectOnlyTheHashOf(intimate, ...left);
  });
});
