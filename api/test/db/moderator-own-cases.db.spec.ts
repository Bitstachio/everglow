/**
 * Who may decide a case a platform moderator is part of, against a real
 * Postgres: what makes it theirs is read from the reports, the event's
 * organizers and the other moderators (docs/moderation.md §8). Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * holding no moderators. It creates its own users and events and deletes them
 * afterwards. S3, push notifications and the logger are stubs.
 */
import { AccessLevel, PlatformRole, Prisma, ReportReason, ReportTargetType } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { ReportResolutionAction } from "src/moderation/moderation.constants";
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
const SUB_PREFIX = "dbtest|owncases|";

describeDbSuite("moderator own cases")("a moderator's own cases against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const eventIds: string[] = [];
  const reportIds: string[] = [];
  let eventId: string;
  let moderatorId: string;
  let anotherModeratorId: string;
  let reporterId: string;
  let memberId: string;
  let photoId: string;

  const s3 = {
    copyObject: jest.fn().mockResolvedValue({ sha256: null }),
    deleteObject: jest.fn().mockResolvedValue(undefined),
    deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
    headObject: jest.fn().mockResolvedValue({ exists: true }),
  };
  const config = { getOrThrow: () => 365 };
  const evidence = new EvidenceService(
    prisma as never,
    s3 as never,
    config as never,
    logger as never,
    { removeCopies: () => Promise.resolve([]), findReportsWithCopiesLeft: () => Promise.resolve([]) } as never,
  );
  const purge = { purgeObjects: jest.fn() };
  const reports = new ReportsService(
    prisma as never,
    new AbilityFactory(prisma as never),
    new PhotoVisibilityService(prisma as never),
    s3 as never,
    purge as never,
    evidence,
    {
      notify: jest.fn().mockResolvedValue(0),
      notifyReportToCheck: jest.fn().mockResolvedValue(0),
      kick: jest.fn(),
    } as never,
    config as never,
    logger as never,
  );
  const enforcement = new PlatformEnforcementService(
    prisma as never,
    s3 as never,
    evidence,
    purge as never,
    logger as never,
  );
  const moderation = new PlatformModerationService(prisma as never, s3 as never, evidence, logger as never);

  const newModerator = async () => {
    const id = await createUser(prisma, SUB_PREFIX);
    await prisma.user.update({ where: { id }, data: { platformRole: PlatformRole.MODERATOR } });
    return id;
  };

  const newReport = async (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        reporterId,
        targetType: ReportTargetType.MEMBER,
        reportedUserId: memberId,
        reason: ReportReason.OTHER,
        ...data,
      },
    });
    reportIds.push(id);
    return id;
  };
  const aboutPhoto = () => ({ targetType: ReportTargetType.PHOTO, photoId });
  const aboutEvent = () => ({ targetType: ReportTargetType.EVENT, reportedUserId: null });
  const organize = (userId: string) => addMember(prisma, eventId, userId, AccessLevel.ORGANIZER);
  const verdict = (reportId: string, action: ReportResolutionAction) => (callerId: string) =>
    reports.resolveAsPlatform(reportId, callerId, action);

  /** What the audit log says about the last decision. */
  const loggedOwnCase = () => {
    const lines = logger.info.mock.calls.map(([line]: [{ ownCase?: boolean }]) => line);
    return lines.filter((line) => line.ownCase !== undefined).at(-1)?.ownCase;
  };

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    // Another suite's leftover would count as a moderator who can act.
    expect(await prisma.user.count({ where: { platformRole: PlatformRole.MODERATOR } })).toBe(0);
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    eventId = await createEvent(prisma, { coverS3Key: "covers/db-test", underReviewAt: new Date() });
    eventIds.push(eventId);
    moderatorId = await newModerator();
    anotherModeratorId = await newModerator();
    await organize(await createUser(prisma, SUB_PREFIX));
    reporterId = await createUser(prisma, SUB_PREFIX);
    memberId = await createUser(prisma, SUB_PREFIX);
    await addMember(prisma, eventId, reporterId, AccessLevel.PARTICIPANT);
    await addMember(prisma, eventId, memberId, AccessLevel.PARTICIPANT);
    photoId = await createPhoto(prisma, eventId, memberId);
  });

  afterEach(async () => {
    await prisma.report.deleteMany({ where: { id: { in: reportIds.splice(0) } } });
    await cleanUp(prisma, eventIds.splice(0), SUB_PREFIX);
  });

  afterAll(() => prisma.$disconnect());

  type Decision = (callerId: string) => Promise<unknown>;
  /** Makes the case the moderator's own, and returns the decision to take on it. */
  type OwnCase = () => Promise<Decision>;

  const eventDecisions: [string, Decision][] = [
    ["suspending the event", (callerId) => enforcement.suspendEvent(eventId, callerId)],
    ["restoring the event", (callerId) => enforcement.restoreEvent(eventId, callerId)],
    ["editing the event", (callerId) => enforcement.editEvent(eventId, callerId, { title: "Renamed" })],
    ["removing the event's cover", (callerId) => enforcement.removeCover(eventId, callerId)],
    ["deleting the event", (callerId) => enforcement.deleteEvent(eventId, callerId)],
    ["lifting the event's review", (callerId) => moderation.liftReview(eventId, callerId)],
  ];
  const ownReports: [string, OwnCase][] = [
    ["a report they filed", async () => verdict(await newReport({ reporterId: moderatorId }), "DISMISS")],
    [
      "someone else's report on a photo they reported as well",
      async () => {
        await newReport({ ...aboutPhoto(), reporterId: moderatorId });
        return verdict(await newReport(aboutPhoto()), "REMOVE_PHOTO");
      },
    ],
    ["a report about them", async () => verdict(await newReport({ reportedUserId: moderatorId }), "DISMISS")],
    [
      "a report about their photo",
      async () => {
        photoId = await createPhoto(prisma, eventId, moderatorId);
        return verdict(await newReport({ ...aboutPhoto(), reportedUserId: moderatorId }), "DISMISS");
      },
    ],
    [
      "a report about an event they organize",
      async () => {
        await organize(moderatorId);
        return verdict(await newReport(aboutEvent()), "DISMISS");
      },
    ],
    [
      "the removal of a member who reported them",
      async () => {
        await newReport({ reporterId: memberId, reportedUserId: moderatorId });
        return verdict(await newReport(), "REMOVE_MEMBER");
      },
    ],
  ];
  const ownCases: [string, OwnCase][] = [
    ...eventDecisions.flatMap(([decision, decide]): [string, OwnCase][] => [
      [
        `${decision}, when they organize it`,
        async () => {
          await organize(moderatorId);
          return decide;
        },
      ],
      [
        `${decision}, when they have an open report about it`,
        async () => {
          await newReport({ ...aboutEvent(), reporterId: moderatorId });
          return decide;
        },
      ],
    ]),
    [
      "deleting an event with a photo they reported",
      async () => {
        await newReport({ ...aboutPhoto(), reporterId: moderatorId });
        return (callerId) => enforcement.deleteEvent(eventId, callerId);
      },
    ],
    [
      "suspending an account they have an open report about",
      async () => {
        await newReport({ reporterId: moderatorId });
        return (callerId) => enforcement.suspendUser(memberId, callerId);
      },
    ],
    [
      "suspending an account with an open report about them",
      async () => {
        await newReport({ reporterId: memberId, reportedUserId: moderatorId });
        return (callerId) => enforcement.suspendUser(memberId, callerId);
      },
    ],
  ];
  const everyCase = [
    ...ownReports.map(([name, arrange]) => [name, "CANNOT_RESOLVE_OWN_REPORT", arrange] as const),
    ...ownCases.map(([name, arrange]) => [name, "CANNOT_DECIDE_OWN_CASE", arrange] as const),
  ];

  /** Everything the decisions could change. */
  const state = async () => ({
    event: await prisma.event.findUnique({ where: { id: eventId } }),
    reports: await prisma.report.findMany({ where: { id: { in: reportIds } }, orderBy: { id: "asc" } }),
    photos: await prisma.photo.findMany({ where: { eventId }, orderBy: { id: "asc" } }),
    members: await prisma.eventAccess.findMany({ where: { eventId }, orderBy: { userId: "asc" } }),
    member: await prisma.user.findUnique({ where: { id: memberId } }),
  });

  describe.each(everyCase)("%s", (_name, code, arrange) => {
    it("waits for another moderator, who can decide it", async () => {
      const decide = await arrange();
      const before = await state();

      expect(await outcomeOf(decide(moderatorId))).toBe(code);
      expect(await state()).toEqual(before);

      expect(await outcomeOf(decide(anotherModeratorId))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(false);
    });

    it("is theirs to decide when they are the only moderator, and is logged as their own", async () => {
      await prisma.user.update({ where: { id: anotherModeratorId }, data: { platformRole: null } });
      const decide = await arrange();

      expect(await outcomeOf(decide(moderatorId))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(true);
    });
  });

  describe("another moderator who can't take the case", () => {
    const unavailable: [string, () => Promise<unknown>][] = [
      [
        "is suspended",
        () => prisma.user.update({ where: { id: anotherModeratorId }, data: { suspendedAt: new Date() } }),
      ],
      [
        "is deleting their account",
        () => prisma.user.update({ where: { id: anotherModeratorId }, data: { deletionStartedAt: new Date() } }),
      ],
      ["reported the same member", () => newReport({ reporterId: anotherModeratorId })],
    ];

    it.each(unavailable)("who %s doesn't hold it up", async (_why, arrange) => {
      await arrange();
      const reportId = await newReport({ reporterId: moderatorId });

      expect(await outcomeOf(reports.resolveAsPlatform(reportId, moderatorId, "DISMISS"))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(true);
    });
  });

  describe("what isn't the moderator's own case", () => {
    it("is a report on a photo whose child-safety report of theirs the verdict leaves open", async () => {
      const own = await newReport({ ...aboutPhoto(), reporterId: moderatorId, reason: ReportReason.CHILD_SAFETY });
      const reportId = await newReport(aboutPhoto());

      expect(await outcomeOf(reports.resolveAsPlatform(reportId, moderatorId, "DISMISS"))).toBe("succeeded");
      expect(await prisma.report.findUnique({ where: { id: own }, select: { status: true } })).toEqual({
        status: "OPEN",
      });
    });

    it("is an event whose report of theirs has been decided", async () => {
      await newReport({ ...aboutEvent(), reporterId: moderatorId, status: "DISMISSED", resolvedAt: new Date() });

      expect(await outcomeOf(enforcement.suspendEvent(eventId, moderatorId))).toBe("succeeded");
    });

    it("is a report about somebody else in an event they organize", async () => {
      await organize(moderatorId);
      const reportId = await newReport();

      expect(await outcomeOf(reports.resolveAsPlatform(reportId, moderatorId, "DISMISS"))).toBe("succeeded");
    });

    it("is a report whose reporter's account was deleted", async () => {
      const reportId = await newReport({ reporterId: null });

      expect(await outcomeOf(reports.resolveAsPlatform(reportId, moderatorId, "DISMISS"))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(false);
    });
  });
});
