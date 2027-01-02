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
const SUB_PREFIX = "dbtest|orgdismiss|";
const HOUR_MS = 60 * 60 * 1000;
const OPEN = { status: "OPEN", queue: "ORGANIZERS" };
const DISMISSED = { status: "DISMISSED", queue: "ORGANIZERS" };
const WITH_THE_PLATFORM = { status: "OPEN", queue: "PLATFORM" };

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
        notifyPhotoRemoved: jest.fn().mockResolvedValue(0),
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
      const dismiss = (reportId = onScreen) => outcomeOf(reportsOn(a).resolveReport(reportId, organizerId, "DISMISS"));

      it("closes one filed since as well, whose reporter can't send it again", async () => {
        const reporterId = await newMember();
        const { id: unread } = await file(reporterId);

        expect(await dismiss()).toBe("succeeded");

        expect(await reportNow(onScreen)).toEqual(DISMISSED);
        expect(await reportNow(unread)).toEqual(DISMISSED);
        expect(await outcomeOf(file(reporterId))).toBe("REPORT_RECENTLY_DISMISSED");
      });

      it("does so when it dismisses a severe one, which goes to the platform", async () => {
        const severe = await newReport({ reason: ReportReason.VIOLENCE });
        const { id: unread } = await file(await newMember(AccessLevel.ORGANIZER));

        expect(await dismiss(severe)).toBe("succeeded");

        expect(await reportNow(severe)).toEqual(WITH_THE_PLATFORM);
        expect(await reportNow(unread)).toEqual(DISMISSED);
      });
    });

    describe("from an app that says which was the newest it showed", () => {
      const dismiss = (reportId = onScreen, newestTargetReportAt = screenLoadedAt, prisma: unknown = a) =>
        outcomeOf(
          reportsOn(prisma).resolveReport(reportId, organizerId, "DISMISS", undefined, { newestTargetReportAt }),
        );

      it("is refused when one was filed since, and goes on once that one was shown", async () => {
        const { id: unread, createdAt } = await file(await newMember());

        expect(await dismiss()).toBe("CHANGED_SINCE_SHOWN");
        expect(await reportNow(onScreen)).toEqual(OPEN);
        expect(await reportNow(unread)).toEqual(OPEN);

        expect(await dismiss(onScreen, createdAt)).toBe("succeeded");
        expect(await reportNow(onScreen)).toEqual(DISMISSED);
        expect(await reportNow(unread)).toEqual(DISMISSED);
      });

      it("is refused in the same way when it dismisses a severe one, which stays with the organizers", async () => {
        const severe = await newReport({ reason: ReportReason.VIOLENCE });
        const { id: unread } = await file(await newMember(AccessLevel.ORGANIZER));

        expect(await dismiss(severe)).toBe("CHANGED_SINCE_SHOWN");

        expect(await reportNow(severe)).toEqual(OPEN);
        expect(await reportNow(unread)).toEqual(OPEN);
      });

      it("isn't held up by a severe one filed since, which the platform gets to read", async () => {
        const { id: severe } = await file(await newMember(), ReportReason.VIOLENCE);

        expect(await dismiss()).toBe("succeeded");

        expect(await reportNow(onScreen)).toEqual(DISMISSED);
        expect(await reportNow(severe)).toEqual(WITH_THE_PLATFORM);
      });

      it("says nothing of a report that organizers never see", async () => {
        const { id: hidden } = await file(await newMember(), ReportReason.CHILD_SAFETY);

        expect(await dismiss()).toBe("succeeded");

        expect(await reportNow(hidden)).toEqual(WITH_THE_PLATFORM);
      });

      it("isn't held up by an ordinary one that is with the platform already, which stays there", async () => {
        const escalated = await newReport({ queue: "PLATFORM", createdAt: new Date() });

        expect(await dismiss()).toBe("succeeded");

        expect(await reportNow(onScreen)).toEqual(DISMISSED);
        expect(await reportNow(escalated)).toEqual(WITH_THE_PLATFORM);
      });

      describe("about a moderator", () => {
        beforeEach(() => a.user.update({ where: { id: memberId }, data: { platformRole: "MODERATOR" } }));

        it.each([ReportReason.OTHER, ReportReason.VIOLENCE])(
          "isn't held up by one filed since when it dismisses a %s one: the platform gets to read it",
          async (reason) => {
            const decided = await newReport({ reason });
            const { id: unread } = await file(await newMember(AccessLevel.ORGANIZER));

            expect(await dismiss(decided)).toBe("succeeded");

            expect(await reportNow(decided)).toEqual(reason === "OTHER" ? DISMISSED : WITH_THE_PLATFORM);
            expect(await reportNow(onScreen)).toEqual(WITH_THE_PLATFORM);
            expect(await reportNow(unread)).toEqual(WITH_THE_PLATFORM);
          },
        );

        // It marks the ones it leaves open, so it must not hold those either while it waits (see below).
        it.each([ReportReason.OTHER, ReportReason.VIOLENCE])(
          "holds none of the others while a %s one waits for one that is being filed",
          async (reason) => {
            const decided = await newReport({ reason });
            const reporterId = await newMember(AccessLevel.ORGANIZER);
            let dismissed: Promise<unknown> | undefined;
            let free: unknown;
            await file(
              reporterId,
              ReportReason.OTHER,
              changedAfter(a, "Report", "createManyAndReturn", async () => {
                dismissed = dismiss(decided, screenLoadedAt, b);
                await new Promise((resolve) => setTimeout(resolve, 300));
                free = await outcomeOf(
                  b.$queryRaw`SELECT 1 FROM "Report" WHERE "id" = ${onScreen}::uuid FOR UPDATE NOWAIT`,
                );
              }),
            );

            expect(await dismissed).toBe("succeeded");
            expect(free).toBe("succeeded");
          },
        );
      });

      it("isn't held up by one of their own, which stays open", async () => {
        const { id: own } = await file(organizerId);

        expect(await dismiss()).toBe("succeeded");

        expect(await reportNow(own)).toEqual(OPEN);
      });

      it.each<[string, Partial<Prisma.ReportUncheckedCreateInput> | "own", string]>([
        ["closed already", { status: "DISMISSED", resolvedAt: new Date() }, "REPORT_ALREADY_RESOLVED"],
        ["with the platform", { queue: "PLATFORM" }, "REPORT_ESCALATED"],
        ["their own", "own", "CANNOT_RESOLVE_OWN_REPORT"],
      ])("says first that the report is %s, not that another came", async (_what, data, refusal) => {
        const reportId = await newReport(data === "own" ? { reporterId: organizerId } : data);
        await file(await newMember());

        expect(await dismiss(reportId)).toBe(refusal);
      });

      it("tells an organizer it is about nothing but that it isn't theirs", async () => {
        await a.eventAccess.updateMany({ where: { eventId, userId: memberId }, data: { accessLevel: "ORGANIZER" } });
        const asSubject = () =>
          outcomeOf(
            reportsOn(a).resolveReport(onScreen, memberId, "DISMISS", undefined, {
              newestTargetReportAt: screenLoadedAt,
            }),
          );
        expect(await asSubject()).toBe("ORGANIZER_ONLY");

        await newReport({ createdAt: new Date() });

        expect(await asSubject()).toBe("ORGANIZER_ONLY");
      });

      describe.each([ReportReason.OTHER, ReportReason.VIOLENCE])(
        "a %s report, while someone files another",
        (reason) => {
          const pause = () => new Promise((resolve) => setTimeout(resolve, 300));
          let decided: string;
          let reporterId: string;

          beforeEach(async () => {
            decided = await newReport({ reason });
            // A severe report hides the photo from everyone but the organizers.
            reporterId = await newMember(AccessLevel.ORGANIZER);
          });

          it("waits for one that isn't saved yet, and is refused then", async () => {
            let dismissed: Promise<unknown> | undefined;
            const { id: unread } = await file(
              reporterId,
              ReportReason.OTHER,
              changedAfter(a, "Report", "createManyAndReturn", () => {
                dismissed = dismiss(decided, screenLoadedAt, b);
                return pause();
              }),
            );

            expect(await dismissed).toBe("CHANGED_SINCE_SHOWN");
            expect(await reportNow(decided)).toEqual(OPEN);
            expect(await reportNow(unread)).toEqual(OPEN);
          });

          // Filing takes the target's lock and then its row. A repeat by the same reporter would wait for the row that
          // is being closed, so a dismissal that held it while it waits for the lock would never end.
          it("holds no report while it waits for one", async () => {
            let dismissed: Promise<unknown> | undefined;
            let free: unknown;
            await file(
              reporterId,
              ReportReason.OTHER,
              changedAfter(a, "Report", "createManyAndReturn", async () => {
                dismissed = dismiss(decided, screenLoadedAt, b);
                await pause();
                free = await outcomeOf(
                  b.$queryRaw`SELECT 1 FROM "Report" WHERE "id" = ${decided}::uuid FOR UPDATE NOWAIT`,
                );
              }),
            );
            await dismissed;

            expect(free).toBe("succeeded");
          });

          it("leaves one open that comes once it has checked", async () => {
            let filed: ReturnType<typeof file> | undefined;
            const dismissed = await dismiss(
              decided,
              screenLoadedAt,
              changedAfter(a, "Report", "findFirst", () => {
                filed = file(reporterId, ReportReason.OTHER, b);
                return pause();
              }),
            );

            expect(dismissed).toBe("succeeded");
            expect(await reportNow((await filed!).id)).toEqual(OPEN);
          });
        },
      );
    });

    it("isn't asked of a removal, which upholds one filed since", async () => {
      const { id: unread } = await file(await newMember());

      expect(
        await outcomeOf(
          reportsOn(a).resolveReport(onScreen, organizerId, photoId ? "REMOVE_PHOTO" : "REMOVE_MEMBER", undefined, {
            newestTargetReportAt: screenLoadedAt,
          }),
        ),
      ).toBe("succeeded");

      expect(await reportNow(unread)).toEqual({ status: "ACTIONED", queue: "ORGANIZERS" });
    });
  });
});
