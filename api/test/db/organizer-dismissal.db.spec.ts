/**
 * What an organizer's dismissal closes with it, against a real Postgres: the
 * reports on the same photo or person, also one filed after their screen
 * loaded (docs/moderation.md §3). Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards. S3, push
 * notifications and the logger are stubs.
 */
import { AccessLevel, Prisma, ReportReason } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { ReportsService } from "src/moderation/reports.service";
import {
  addMember,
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
const SUB_PREFIX = "dbtest|orgdismiss|";
const HOUR_MS = 60 * 60 * 1000;

describeDbSuite("organizer dismissal")("an organizer's dismissal against Postgres", () => {
  const a = newClient();
  const b = newClient();
  const eventIds: string[] = [];
  let eventId: string;
  let organizerId: string;
  let memberId: string;

  const s3 = {
    copyObject: jest.fn().mockResolvedValue({ sha256: null }),
    deleteObject: jest.fn().mockResolvedValue(undefined),
    headObject: jest.fn().mockResolvedValue({ exists: true }),
  };
  const config = { getOrThrow: () => 365 };
  const reportsOn = (prisma: unknown) =>
    new ReportsService(
      prisma as never,
      new AbilityFactory(prisma as never),
      new PhotoVisibilityService(prisma as never),
      s3 as never,
      { purgeObjects: jest.fn() } as never,
      new EvidenceService(prisma as never, s3 as never, config as never, quietLogger() as never, {} as never),
      {
        notify: jest.fn().mockResolvedValue(0),
        notifyReportToCheck: jest.fn().mockResolvedValue(0),
        kick: jest.fn(),
      } as never,
      config as never,
      quietLogger() as never,
    );

  const newMember = async (accessLevel: AccessLevel = AccessLevel.PARTICIPANT) => {
    const id = await createUser(a, SUB_PREFIX);
    await addMember(a, eventId, id, accessLevel);
    return id;
  };

  beforeEach(async () => {
    eventId = await createEvent(a);
    eventIds.push(eventId);
    organizerId = await newMember(AccessLevel.ORGANIZER);
    memberId = await newMember();
  });

  afterEach(async () => {
    await a.report.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanUp(a, eventIds.splice(0), SUB_PREFIX);
  });

  afterAll(() => Promise.all([a.$disconnect(), b.$disconnect()]));

  describe.each(["photo", "person"] as const)("of the reports on a %s", (about) => {
    /** When the newest report was filed that the organizer's screen showed. */
    const screenLoadedAt = new Date(Date.now() - HOUR_MS);
    let photoId: string | null;
    let onScreen: string;

    const newReport = async (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
      const { id } = await a.report.create({
        data: {
          eventId,
          eventTitle: "Db test",
          reporterId: await newMember(),
          targetType: photoId ? "PHOTO" : "MEMBER",
          photoId,
          reportedUserId: memberId,
          reason: ReportReason.OTHER,
          createdAt: screenLoadedAt,
          ...data,
        },
      });
      return id;
    };
    /** As a member sends it, now: after the screen loaded. */
    const file = async (reporterId: string, reason: ReportReason = ReportReason.OTHER, prisma: unknown = a) =>
      photoId
        ? reportsOn(prisma).reportPhoto(photoId, reporterId, { reason })
        : reportsOn(prisma).reportMember(eventId, memberId, reporterId, { reason });
    const reportNow = async (id: string) =>
      a.report.findUniqueOrThrow({ where: { id }, select: { status: true, queue: true } });

    beforeEach(async () => {
      photoId = about === "photo" ? await createPhoto(a, eventId, memberId) : null;
      onScreen = await newReport();
    });

    describe("from an app that doesn't say what it showed", () => {
      const dismiss = () => outcomeOf(reportsOn(a).resolveReport(onScreen, organizerId, "DISMISS"));

      it("closes one filed since as well, whose reporter can't send it again", async () => {
        const reporterId = await newMember();
        const { id: unread } = await file(reporterId);

        expect(await dismiss()).toBe("succeeded");

        expect(await reportNow(onScreen)).toEqual({ status: "DISMISSED", queue: "ORGANIZERS" });
        expect(await reportNow(unread)).toEqual({ status: "DISMISSED", queue: "ORGANIZERS" });
        expect(await outcomeOf(file(reporterId))).toBe("REPORT_RECENTLY_DISMISSED");
      });
    });
  });
});
