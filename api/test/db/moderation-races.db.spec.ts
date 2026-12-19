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
import { NotFoundException } from "@nestjs/common";
import { AccessLevel, Prisma, PrismaClient, ReportReason, ReportStatus } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EventsService } from "src/events/events.service";
import { BlocksService } from "src/moderation/blocks.service";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { ReportsService } from "src/moderation/reports.service";
import { PhotosService } from "src/photos/photos.service";
import {
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  outcomeOf,
  quietLogger,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|modraces|";

describeDbSuite("moderation races")("moderation races against Postgres", () => {
  const a = newClient();
  const b = newClient();
  const eventIds: string[] = [];
  const reportIds: string[] = [];
  let eventId: string;
  let organizerId: string;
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
  const reportsOn = (prisma: unknown) =>
    new ReportsService(
      prisma as never,
      new AbilityFactory(prisma as never),
      new PhotoVisibilityService(prisma as never),
      s3 as never,
      { purgeObjects: jest.fn() } as never,
      evidenceOn(prisma) as never,
      {
        notify: jest.fn().mockResolvedValue(0),
        notifyReportToCheck: jest.fn().mockResolvedValue(0),
        kick: jest.fn(),
      } as never,
      quietLogger() as never,
    );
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

    it("answers 404 for an event", async () => {
      const late = reportsOn(changedAfter(a, "Report", "findFirst", () => b.event.delete({ where: { id: eventId } })));

      expect(await outcomeOf(late.reportEvent(eventId, reporterId, dto))).toBeInstanceOf(NotFoundException);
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
          reportsOn(slow(a)).resolveAsPlatform(first, organizerId, "REMOVE_PHOTO"),
          reportsOn(slow(b)).resolveAsPlatform(second, organizerId, "REMOVE_PHOTO"),
        ],
      ],
      [
        "by an organizer and a moderator",
        (first, second) => [
          reportsOn(slow(a)).resolveReport(first, organizerId, "REMOVE_PHOTO"),
          reportsOn(slow(b)).resolveAsPlatform(second, organizerId, "REMOVE_PHOTO"),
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

  describe("a verdict at the same time as another change to the same reports", () => {
    const pause = () => new Promise((resolve) => setTimeout(resolve, 200));
    const verdictOn = (reportId: string, action: "REMOVE_PHOTO" | "DISMISS") =>
      outcomeOf(
        reportsOn(changedAfter(a, "Report", "updateManyAndReturn", pause)).resolveAsPlatform(
          reportId,
          organizerId,
          action,
        ),
      );
    /** Starts once the verdict has closed its own report and is about to close the others. */
    const meanwhile = async (change: () => Promise<unknown>) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return outcomeOf(change());
    };
    const photosOn = (prisma: unknown) =>
      new PhotosService(
        prisma as never,
        new AbilityFactory(prisma as never),
        { deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })) } as never,
        {} as never,
        {} as never,
        { preserveBeforeDelete: (keys: string[]) => Promise.resolve({ deletable: keys, retained: [] }) } as never,
        {} as never,
        quietLogger() as never,
      );
    const eventsOn = (prisma: unknown) =>
      new EventsService(
        prisma as never,
        new AbilityFactory(prisma as never),
        { purgeObjects: jest.fn() } as never,
        {} as never,
        {} as never,
        {} as never,
        quietLogger() as never,
      );

    it.each<[string, (photoId: string) => Promise<unknown>]>([
      ["the photo being deleted", (photoId) => photosOn(b).deletePhoto(photoId, organizerId)],
      ["its uploader being removed", () => eventsOn(b).removeUserFromEvent(eventId, organizerId, memberId, "DELETE")],
      ["its uploader leaving with their photos", () => eventsOn(b).leaveEvent(eventId, memberId, "DELETE")],
      ["the platform deleting the event", () => enforcementOn(b).deleteEvent(eventId, organizerId)],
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
        meanwhile(() => enforcementOn(b).suspendUser(memberId, organizerId)),
      ]);

      expect(outcomes).toEqual(["succeeded", "succeeded"]);
    });

    it.each<[string, (service: PlatformEnforcementService) => Promise<unknown>]>([
      ["suspending", (service) => service.suspendEvent(eventId, organizerId)],
      ["restoring", (service) => service.restoreEvent(eventId, organizerId)],
    ])("ends without an error next to another moderator %s the event", async (_, change) => {
      await a.event.update({ where: { id: eventId }, data: { underReviewAt: new Date() } });
      const reportId = await newReport({ targetType: "EVENT", reportedUserId: null, queue: "PLATFORM" });

      const outcomes = await Promise.all([verdictOn(reportId, "DISMISS"), meanwhile(() => change(enforcementOn(b)))]);

      expect(outcomes).toEqual(["succeeded", "succeeded"]);
    });
  });

  it.each<[string, (service: ReportsService, reportId: string) => Promise<unknown>]>([
    ["organizer", (service, reportId) => service.resolveReport(reportId, organizerId, "REMOVE_MEMBER")],
    ["moderator", (service, reportId) => service.resolveAsPlatform(reportId, organizerId, "REMOVE_MEMBER")],
  ])("answers REPORTED_MEMBER_GONE to the %s removing a member whose account was just deleted", async (_, remove) => {
    const photoId = await createPhoto(a, eventId, memberId);
    const reportId = await newReport({ targetType: "PHOTO", photoId });
    const late = reportsOn(changedAfter(a, "Photo", "findUnique", () => b.user.delete({ where: { id: memberId } })));

    expect(await outcomeOf(remove(late, reportId))).toBe("REPORTED_MEMBER_GONE");
    expect((await a.report.findUniqueOrThrow({ where: { id: reportId } })).status).toBe(ReportStatus.OPEN);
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

  describe("suspending an account that was just deleted", () => {
    const deletedAfterRead = () =>
      enforcementOn(changedAfter(a, "User", "findUnique", () => b.user.delete({ where: { id: memberId } })));

    it("answers 404", async () => {
      expect(await outcomeOf(deletedAfterRead().suspendUser(memberId, organizerId))).toBeInstanceOf(NotFoundException);
    });

    it("lifts the suspension its tombstone carries", async () => {
      await a.user.update({ where: { id: memberId }, data: { suspendedAt: new Date() } });
      const providerSubHash = "f".repeat(64);
      const late = enforcementOn(
        changedAfter(a, "User", "findUnique", () =>
          b.$transaction([
            b.deletedProviderSub.create({
              data: { providerSubHash, formerUserId: memberId, suspendedAt: new Date() },
            }),
            b.user.delete({ where: { id: memberId } }),
          ]),
        ),
      );

      try {
        expect(await outcomeOf(late.unsuspendUser(memberId, organizerId))).toBe("succeeded");
        const tombstone = await a.deletedProviderSub.findUniqueOrThrow({ where: { providerSubHash } });
        expect(tombstone.suspendedAt).toBeNull();
      } finally {
        await a.deletedProviderSub.deleteMany({ where: { providerSubHash } });
      }
    });
  });
});
