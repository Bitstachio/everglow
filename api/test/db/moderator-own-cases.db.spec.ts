/**
 * Who may decide a case a platform moderator is part of, against a real
 * Postgres: what makes it theirs is read from the reports, the event's
 * organizers (docs/moderation.md §8). Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * holding no moderators. It creates its own users and events and deletes them
 * afterwards. S3, push notifications and the logger are stubs.
 */
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import {
  AccessLevel,
  PlatformRole,
  Prisma,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { isNobodyFree } from "src/moderation/own-case";
import { EventLookupService } from "src/moderation/platform/event-lookup.service";
import { EventPlanService } from "src/plans/event-plan.service";
import { AbilityFactory } from "src/casl/ability.factory";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { coverVersionOf } from "src/moderation/platform/event-covers";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { PlatformReportMapper } from "src/moderation/platform/platform-report.mapper";
import { ReportResolutionAction } from "src/moderation/moderation.constants";
import { ReportsService } from "src/moderation/reports.service";
import { alertRemovalDeadlines, removalDueAtFor } from "src/moderation/report-deadlines";
import {
  accountDeletionOn,
  addMember,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  eventAsShown,
  newClient,
  outcomeOf,
  quietLogger,
  reportAsShown,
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
    getObjectStream: jest.fn(() => Promise.resolve({ body: Readable.from([]) })),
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
      notifyPhotoRemoved: jest.fn().mockResolvedValue(0),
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
  const deletion = accountDeletionOn(prisma, logger).platform;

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

  const leaveNobodyElse = () => prisma.user.update({ where: { id: anotherModeratorId }, data: { platformRole: null } });

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    // Another suite's leftover would count as a moderator who can act.
    expect(await prisma.user.count({ where: { platformRole: { not: null } } })).toBe(0);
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
    [
      "restoring the event",
      async (callerId) => enforcement.restoreEvent(eventId, callerId, await eventAsShown(prisma, eventId, "RESTORE")),
    ],
    ["editing the event", (callerId) => enforcement.editEvent(eventId, callerId, "Renamed", { title: "Db test" })],
    [
      "removing the event's cover",
      (callerId) => enforcement.removeCover(eventId, callerId, coverVersionOf("covers/db-test")!),
    ],
    ["deleting the event", (callerId) => enforcement.deleteEvent(eventId, callerId)],
    [
      "lifting the event's review",
      async (callerId) => moderation.liftReview(eventId, callerId, await eventAsShown(prisma, eventId, "END_REVIEW")),
    ],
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
      "deleting an account they have an open report about",
      async () => {
        await newReport({ reporterId: moderatorId });
        return (callerId) => deletion.deleteUser(memberId, callerId, "KEEP");
      },
    ],
  ];
  const whileReported: [string, OwnCase][] = [
    [
      "the removal of a member while a report about them is open in the event",
      async () => {
        await newReport({ reportedUserId: moderatorId });
        return verdict(await newReport(), "REMOVE_MEMBER");
      },
    ],
    [
      "the removal of a member while a report about the event is open, which they organize",
      async () => {
        await organize(moderatorId);
        await newReport(aboutEvent());
        return verdict(await newReport(), "REMOVE_MEMBER");
      },
    ],
    [
      "suspending an account while a report about an event they organize is open",
      async () => {
        await organize(moderatorId);
        await newReport(aboutEvent());
        return (callerId) => enforcement.suspendUser(memberId, callerId);
      },
    ],
    [
      "suspending an account while a report about them is open",
      async () => {
        await newReport({ reportedUserId: moderatorId });
        return (callerId) => enforcement.suspendUser(memberId, callerId);
      },
    ],
    [
      "deleting an account while a report about them is open",
      async () => {
        await newReport({ reportedUserId: moderatorId });
        return (callerId) => deletion.deleteUser(memberId, callerId, "KEEP");
      },
    ],
  ];
  const everyCase = [
    ...ownReports.map(([name, arrange]) => [name, "CANNOT_RESOLVE_OWN_REPORT", arrange] as const),
    ...ownCases.map(([name, arrange]) => [name, "CANNOT_DECIDE_OWN_CASE", arrange] as const),
    ...whileReported.map(([name, arrange]) => [name, "OWN_REPORT_WAITS", arrange] as const),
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
    it("is refused for them, and open to a moderator who is no part of it", async () => {
      const decide = await arrange();
      const before = await state();

      expect(await outcomeOf(decide(moderatorId))).toBe(code);
      expect(await state()).toEqual(before);

      expect(await outcomeOf(decide(anotherModeratorId))).toBe("succeeded");
    });

    it("is nobody's to decide while every moderator is part of it, until someone else has the role", async () => {
      await leaveNobodyElse();
      const decide = await arrange();
      const before = await state();

      expect(await outcomeOf(decide(moderatorId))).toBe(code);
      expect(await state()).toEqual(before);
      expect(await outcomeOf(decide(await newModerator()))).toBe("succeeded");
    });
  });

  // Who reported them must not show from whom they can act against (own-report-secrecy.db.spec.ts asks it of every route).
  describe("while a report about the moderator is open", () => {
    const suspend = (userId: string) => outcomeOf(enforcement.suspendUser(userId, moderatorId));
    const remove = (userId: string) => outcomeOf(deletion.deleteUser(userId, moderatorId, "KEEP"));

    it("is refused for every account alike, whatever would be said about it otherwise", async () => {
      await newReport({ reportedUserId: moderatorId });
      const suspended = await createUser(prisma, SUB_PREFIX);
      await prisma.user.update({ where: { id: suspended }, data: { suspendedAt: new Date() } });

      for (const userId of [reporterId, memberId, suspended, anotherModeratorId, moderatorId, randomUUID()]) {
        expect(await suspend(userId)).toBe("OWN_REPORT_WAITS");
        expect(await remove(userId)).toBe("OWN_REPORT_WAITS");
      }
      // Nor does the log the other moderators read say whom they tried.
      expect(logger.info).not.toHaveBeenCalled();
      expect(await prisma.adminAuditEntry.count({ where: { actorId: moderatorId } })).toBe(0);
    });

    it("lets them suspend again once it is decided", async () => {
      const reportId = await newReport({ reportedUserId: moderatorId });
      await reports.resolveAsPlatform(reportId, anotherModeratorId, "DISMISS");

      expect(await suspend(reporterId)).toBe("succeeded");
    });

    it("lets them remove a member from another event, and stop an event or a photo", async () => {
      await newReport({ reportedUserId: moderatorId });
      const elsewhere = await createEvent(prisma);
      eventIds.push(elsewhere);
      await addMember(prisma, elsewhere, memberId, AccessLevel.PARTICIPANT);

      const removal = verdict(await newReport({ eventId: elsewhere }), "REMOVE_MEMBER");
      expect(await outcomeOf(removal(moderatorId))).toBe("succeeded");
      expect(await outcomeOf(verdict(await newReport(aboutPhoto()), "REMOVE_PHOTO")(moderatorId))).toBe("succeeded");
      expect(await outcomeOf(enforcement.suspendEvent(elsewhere, moderatorId))).toBe("succeeded");
    });

    it("frees two reported moderators as soon as they decide each other's report", async () => {
      const aboutThem = await newReport({ reportedUserId: moderatorId });
      const aboutTheOther = await newReport({ reportedUserId: anotherModeratorId });

      expect(await suspend(reporterId)).toBe("OWN_REPORT_WAITS");
      expect(await outcomeOf(verdict(aboutTheOther, "DISMISS")(moderatorId))).toBe("succeeded");
      expect(await outcomeOf(verdict(aboutThem, "DISMISS")(anotherModeratorId))).toBe("succeeded");
      expect(await suspend(reporterId)).toBe("succeeded");
    });
  });

  // One rule for both roles: an admin is excused from nothing, and can take a moderator's case.
  describe.each([
    ["an admin", PlatformRole.ADMIN, "a moderator", PlatformRole.MODERATOR],
    ["a moderator", PlatformRole.MODERATOR, "an admin", PlatformRole.ADMIN],
    ["an admin", PlatformRole.ADMIN, "another admin", PlatformRole.ADMIN],
  ])("%s (%s) whose own case %s could take", (_who, role, _other, anotherRole) => {
    beforeEach(async () => {
      await prisma.user.update({ where: { id: moderatorId }, data: { platformRole: role } });
      await prisma.user.update({ where: { id: anotherModeratorId }, data: { platformRole: anotherRole } });
    });

    it("leaves it to them", async () => {
      const filed = await newReport({ reporterId: moderatorId });
      const aboutThem = await newReport({ reportedUserId: moderatorId });
      await newReport({ ...aboutEvent(), reporterId: moderatorId });
      const before = await state();

      expect(await outcomeOf(verdict(filed, "DISMISS")(moderatorId))).toBe("CANNOT_RESOLVE_OWN_REPORT");
      expect(await outcomeOf(moderation.openReport(aboutThem, moderatorId))).toBe("CANNOT_HANDLE_OWN_REPORT");
      expect(await outcomeOf(enforcement.suspendEvent(eventId, moderatorId))).toBe("CANNOT_DECIDE_OWN_CASE");
      expect(await state()).toEqual(before);

      expect(await outcomeOf(verdict(filed, "DISMISS")(anotherModeratorId))).toBe("succeeded");
      expect(await outcomeOf(moderation.openReport(aboutThem, anotherModeratorId))).toBe("succeeded");
      expect(await outcomeOf(enforcement.suspendEvent(eventId, anotherModeratorId))).toBe("succeeded");
    });

    it("can't suspend or delete them, nor themselves, nor the other way round", async () => {
      const suspend = (userId: string, callerId: string) => outcomeOf(enforcement.suspendUser(userId, callerId));
      const remove = (userId: string, callerId: string) => outcomeOf(deletion.deleteUser(userId, callerId, "KEEP"));
      const both = [moderatorId, anotherModeratorId];
      for (const callerId of both) {
        for (const userId of both) expect(await remove(userId, callerId)).toBe("CANNOT_DELETE_MODERATOR");
      }
      expect(await prisma.user.count({ where: { id: { in: both }, deletionStartedAt: null } })).toBe(2);

      expect(await suspend(anotherModeratorId, moderatorId)).toBe("CANNOT_SUSPEND_MODERATOR");
      expect(await suspend(moderatorId, anotherModeratorId)).toBe("CANNOT_SUSPEND_MODERATOR");
      expect(
        await prisma.user.count({ where: { suspendedAt: { not: null }, providerSub: { startsWith: SUB_PREFIX } } }),
      ).toBe(0);
    });
  });

  // The runbook says what to do then (api/docs/moderation-runbook.md).
  it("leaves the removal of two moderators who are both reported in the event to a third one", async () => {
    const reported = [moderatorId, anotherModeratorId];
    const about: string[] = [];
    for (const reportedUserId of reported) {
      await addMember(prisma, eventId, reportedUserId, AccessLevel.PARTICIPANT);
      about.push(await newReport({ reportedUserId }));
    }

    expect(await outcomeOf(verdict(about[1], "REMOVE_MEMBER")(moderatorId))).toBe("OWN_REPORT_WAITS");
    expect(await outcomeOf(verdict(about[0], "REMOVE_MEMBER")(anotherModeratorId))).toBe("OWN_REPORT_WAITS");

    await prisma.user.update({ where: { id: reporterId }, data: { platformRole: "MODERATOR" } });
    await prisma.report.updateMany({ where: { id: { in: about } }, data: { reporterId: null } });
    for (const id of about) expect(await outcomeOf(verdict(id, "REMOVE_MEMBER")(reporterId))).toBe("succeeded");
    expect(await prisma.eventAccess.count({ where: { eventId, userId: { in: reported } } })).toBe(0);
  });

  // What only a decision needs is kept from whoever may not take it, and from nobody else: they send it back, so
  // without it they could never decide.
  describe("what a decision on an event under review would delete, with its gallery closed", () => {
    const lookup = new EventLookupService(prisma as never, new EventPlanService(prisma as never), logger as never);
    const upheld = { status: ReportStatus.ACTIONED, resolvedAt: new Date() };
    const everyPhoto = { photos: 1, event: false };
    // The report about an event that a moderator organizes is about them, so a restore leaves it OPEN, and with it the
    // review that keeps the photos (docs/moderation.md §3).
    const restored = (isAboutModerator: boolean) => ({
      lossIfRestored: isAboutModerator ? { photos: 0, event: false } : everyPhoto,
      newestEventReportAt: isAboutModerator ? null : (expect.any(Date) as Date),
    });
    let reportId: string;
    beforeEach(async () => {
      const [galleryOpensAt, galleryClosesAt] = [48, 1].map((hours) => new Date(Date.now() - hours * 60 * 60 * 1000));
      const closed = { galleryOpensAt, galleryClosesAt, galleryClosedAt: galleryClosesAt };
      await prisma.event.update({ where: { id: eventId }, data: closed });
    });

    const pageOf = async (callerId: string) => {
      const opened = await lookup.open(callerId, eventId);
      const { lossIfRestored, lossIfReviewEnds, lossIfSuspended, newestEventReportAt } = opened;
      const report = await moderation.getReport(reportId);
      return {
        event: { lossIfRestored, lossIfReviewEnds, lossIfSuspended, newestEventReportAt },
        report: {
          loss: await reports.lossIfDismissed(report, callerId),
          newestTargetReportAt: await reports.newestTargetReportAt(report, callerId),
        },
      };
    };
    type Page = Awaited<ReturnType<typeof pageOf>>;
    const sentBack: [string, (callerId: string, page: Page) => Promise<unknown>][] = [
      [
        "restore",
        async (callerId, { event }) =>
          enforcement.restoreEvent(eventId, callerId, {
            ...(await eventAsShown(prisma, eventId, "RESTORE")),
            loss: event.lossIfRestored!,
            newestEventReportAt: event.newestEventReportAt,
          }),
      ],
      [
        "end the review of",
        async (callerId, { event }) =>
          moderation.liftReview(eventId, callerId, {
            ...(await eventAsShown(prisma, eventId, "END_REVIEW")),
            loss: event.lossIfReviewEnds!,
          }),
      ],
      ["suspend", (callerId, { event }) => enforcement.suspendEvent(eventId, callerId, event.lossIfSuspended!)],
      [
        "dismiss the report about",
        (callerId, { report }) => reports.resolveAsPlatform(reportId, callerId, "DISMISS", undefined, report),
      ],
    ];
    const theirOwn: [string, () => Promise<unknown>, isAboutModerator?: boolean][] = [
      ["they organize", () => organize(moderatorId), true],
      ["with an open report about them", () => newReport({ reportedUserId: moderatorId })],
      ["they reported", () => prisma.report.update({ where: { id: reportId }, data: { reporterId: moderatorId } })],
      ["with an upheld report about them", () => newReport({ reportedUserId: moderatorId, ...upheld })],
    ];
    it.each(sentBack)(
      "lets a moderator who is no part of it %s the event with what their page showed",
      async (_does, act) => {
        reportId = await newReport(aboutEvent());
        const page = await pageOf(moderatorId);

        expect(page.event).toMatchObject({ lossIfRestored: everyPhoto, lossIfReviewEnds: everyPhoto });
        expect(page.report).toMatchObject({ loss: everyPhoto, newestTargetReportAt: page.event.newestEventReportAt });
        expect(await outcomeOf(act(moderatorId, page))).toBe("succeeded");
      },
    );

    it.each(theirOwn)("isn't shown for an event %s", async (_which, arrange, isAboutModerator = false) => {
      reportId = await newReport(aboutEvent());
      await arrange();
      const page = await pageOf(moderatorId);

      expect(page.event).toEqual({
        lossIfRestored: null,
        lossIfReviewEnds: null,
        lossIfSuspended: null,
        newestEventReportAt: null,
      });
      expect(page.report.loss).toBeNull();
      // The rule comes before any comparison with it, which would tell them as much.
      for (const [does, act] of sentBack) {
        const refusal = does.startsWith("dismiss") ? "CANNOT_RESOLVE_OWN_REPORT" : "CANNOT_DECIDE_OWN_CASE";
        expect(await outcomeOf(act(moderatorId, page))).toBe(refusal);
      }
      expect((await pageOf(anotherModeratorId)).event).toMatchObject(restored(isAboutModerator));
    });

    it("isn't shown on a report about them", async () => {
      photoId = await createPhoto(prisma, eventId, moderatorId);
      reportId = await newReport({ ...aboutPhoto(), reportedUserId: moderatorId });

      expect((await pageOf(moderatorId)).report).toEqual({ loss: null, newestTargetReportAt: null });
    });
  });

  it("leaves the reports about them out of an event's open reports, in the list and on its page", async () => {
    await newReport();
    await newReport({ reportedUserId: moderatorId });
    const lookup = new EventLookupService(prisma as never, new EventPlanService(prisma as never), logger as never);
    const countsFor = async (callerId: string) => {
      const { items } = await lookup.search(callerId, { q: eventId });
      return [items[0].openReportCount, (await lookup.open(callerId, eventId)).openReports.organizers];
    };

    expect(await countsFor(moderatorId)).toEqual([1, 1]);
    expect(await countsFor(anotherModeratorId)).toEqual([2, 2]);
  });

  it.each<[string, () => Promise<string>]>([
    ["a report", () => newReport({ reporterId: anotherModeratorId, reportedUserId: moderatorId })],
    [
      "a report about an event",
      async () => {
        await organize(moderatorId);
        return newReport({ ...aboutEvent(), reporterId: anotherModeratorId });
      },
    ],
  ])("says that nobody is free to decide %s until someone else has the role", async (_what, arrange) => {
    const reportId = await arrange();
    expect(await isNobodyFree(prisma, reportId)).toBe(true);

    await newModerator();
    expect(await isNobodyFree(prisma, reportId)).toBe(false);
  });

  it.each<[string, boolean, string, () => Promise<unknown>]>([
    [
      "free when they only filed another report about it",
      false,
      "succeeded",
      () => newReport({ ...aboutEvent(), reporterId: moderatorId, reason: ReportReason.SPAM }),
    ],
    [
      "not free while a report in it is about them",
      true,
      "CANNOT_RESOLVE_OWN_REPORT",
      () => newReport({ reportedUserId: moderatorId }),
    ],
  ])(
    "says of the only moderator, for a report about an event, that they are %s",
    async (_, nobody, outcome, arrange) => {
      await leaveNobodyElse();
      await arrange();
      const reportId = await newReport({ ...aboutEvent(), reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE });

      expect(await isNobodyFree(prisma, reportId)).toBe(nobody);
      expect(await outcomeOf(verdict(reportId, "DISMISS")(moderatorId))).toBe(outcome);
    },
  );

  it("says that a moderator is free who only filed another report on the same photo of a moderator", async () => {
    photoId = await createPhoto(prisma, eventId, anotherModeratorId);
    const onTheirPhoto = { ...aboutPhoto(), reportedUserId: anotherModeratorId };
    await newReport({ ...onTheirPhoto, reporterId: moderatorId });
    const reportId = await newReport(onTheirPhoto);

    expect(await isNobodyFree(prisma, reportId)).toBe(false);
    expect(await outcomeOf(verdict(reportId, "DISMISS")(moderatorId))).toBe("succeeded");
  });

  it("says that a moderator is free who only filed a child-safety report on the same photo", async () => {
    await leaveNobodyElse();
    photoId = await createPhoto(prisma, eventId, memberId);
    const onThePhoto = { ...aboutPhoto(), reportedUserId: memberId };
    await newReport({ ...onThePhoto, reporterId: moderatorId, reason: ReportReason.CHILD_SAFETY });
    const reportId = await newReport({ ...onThePhoto, reason: ReportReason.SPAM });

    expect(await isNobodyFree(prisma, reportId)).toBe(false);
    expect(await outcomeOf(verdict(reportId, "DISMISS")(moderatorId))).toBe("succeeded");
  });

  it("says that nobody is free when both reports on the photo are for child safety", async () => {
    await leaveNobodyElse();
    photoId = await createPhoto(prisma, eventId, memberId);
    const onThePhoto = { ...aboutPhoto(), reportedUserId: memberId, reason: ReportReason.CHILD_SAFETY };
    await newReport({ ...onThePhoto, reporterId: moderatorId });
    const reportId = await newReport(onThePhoto);

    expect(await isNobodyFree(prisma, reportId)).toBe(true);
    expect(await outcomeOf(verdict(reportId, "DISMISS")(moderatorId))).toBe("CANNOT_RESOLVE_OWN_REPORT");
  });

  it.each([
    ["is nobody's when the only moderator reported the same cover", true, "covers/db-test", false],
    ["is nobody's when they did so and the event is gone", true, "covers/db-test", true],
    ["isn't when they reported another cover of the event", false, "covers/db-test-newer", false],
  ])("an intimate-image report on a cover %s", async (_, nobody, theirs, isGone) => {
    await leaveNobodyElse();
    const onCover = (objectS3Key: string, filedBy: string) =>
      newReport({
        ...aboutEvent(),
        ...(isGone ? { eventId: null } : {}),
        reporterId: filedBy,
        reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
        evidence: { create: { objectS3Key } },
      });
    await onCover(theirs, moderatorId);
    const reportId = await onCover("covers/db-test", reporterId);

    expect(await isNobodyFree(prisma, reportId)).toBe(nobody);
    if (nobody) {
      expect(await outcomeOf(verdict(reportId, "REMOVE_PHOTO")(moderatorId))).toBe("CANNOT_RESOLVE_OWN_REPORT");
    }
    expect(await outcomeOf(verdict(reportId, "DISMISS")(moderatorId))).toBe("succeeded");
  });

  it.each([
    ["free when they only filed one on another deleted photo", false, "photos/db-test-other", "succeeded"],
    ["not free when they filed one on the same deleted photo", true, "photos/db-test", "CANNOT_RESOLVE_OWN_REPORT"],
  ])(
    "says of the only moderator, for a report on a deleted photo, that they are %s",
    async (_, nobody, theirs, outcome) => {
      await leaveNobodyElse();
      const onDeleted = (objectS3Key: string, filedBy: string) =>
        newReport({ ...aboutPhoto(), photoId: null, reporterId: filedBy, evidence: { create: { objectS3Key } } });
      await onDeleted(theirs, moderatorId);
      const reportId = await onDeleted("photos/db-test", reporterId);

      expect(await isNobodyFree(prisma, reportId)).toBe(nobody);
      expect(await outcomeOf(verdict(reportId, "DISMISS")(moderatorId))).toBe(outcome);
    },
  );

  it("leaves a report one moderator filed about another to a third one", async () => {
    const reportId = await newReport({ reporterId: anotherModeratorId, reportedUserId: moderatorId });

    for (const callerId of [moderatorId, anotherModeratorId]) {
      expect(await outcomeOf(verdict(reportId, "DISMISS")(callerId))).toBe("CANNOT_RESOLVE_OWN_REPORT");
    }
    expect(await outcomeOf(verdict(reportId, "DISMISS")(await newModerator()))).toBe("succeeded");
  });

  describe("a report about the moderator", () => {
    const NOTE = "A private note";
    const inADay = () => new Date(Date.now() + 24 * 60 * 60 * 1000);
    // Another day than the reports are held until: a hold that changes nothing isn't logged.
    const inTwoDays = () => new Date(Date.now() + 48 * 60 * 60 * 1000);
    const withSubject = (subjectUserId: string | null) => ({
      note: NOTE,
      queue: ReportQueue.PLATFORM,
      holdUntil: inADay(),
      holdReason: "LEGAL" as const,
      evidence: { create: { objectS3Key: `photos/${randomUUID()}`, subjectUserId } },
    });
    const closedAndHeld = () => ({ status: ReportStatus.DISMISSED, resolvedAt: new Date(), holdUntil: inADay() });

    const aboutThem: [string, () => Promise<string>][] = [
      ["about them", () => newReport({ ...withSubject(moderatorId), reportedUserId: moderatorId })],
      [
        "about their photo",
        async () => {
          photoId = await createPhoto(prisma, eventId, moderatorId);
          return newReport({ ...withSubject(moderatorId), ...aboutPhoto(), reportedUserId: moderatorId });
        },
      ],
      [
        "about an event they organize",
        async () => {
          await organize(moderatorId);
          return newReport({ ...withSubject(memberId), ...aboutEvent() });
        },
      ],
      ["about a cover they set", () => newReport({ ...withSubject(moderatorId), ...aboutEvent() })],
      [
        "about them, closed and held",
        () => newReport({ ...withSubject(moderatorId), ...closedAndHeld(), reportedUserId: moderatorId }),
      ],
    ];
    const actions: [string, (reportId: string, callerId: string) => Promise<unknown>][] = [
      ["opened", (reportId, callerId) => moderation.openReport(reportId, callerId)],
      ["looked at", (reportId, callerId) => moderation.openEvidence(reportId, callerId)],
      [
        "held",
        async (reportId, callerId) =>
          moderation.setHold(reportId, callerId, inTwoDays(), "LEGAL", await reportAsShown(prisma, reportId)),
      ],
      [
        "released",
        async (reportId, callerId) => moderation.releaseHold(reportId, callerId, await reportAsShown(prisma, reportId)),
      ],
      [
        "sent to the authorities",
        async (reportId, callerId) =>
          moderation.recordAuthorityReport(reportId, callerId, "REF-1", await reportAsShown(prisma, reportId)),
      ],
    ];
    const everyAction = aboutThem.flatMap(([about, arrange]) =>
      actions.map(([done, act]) => [about, done, arrange, act] as const),
    );

    it.each(everyAction)("%s is %s by another moderator, never by them", async (_about, _done, arrange, act) => {
      const reportId = await arrange();
      const before = await state();

      expect(await outcomeOf(act(reportId, moderatorId))).toBe("CANNOT_HANDLE_OWN_REPORT");
      expect(await state()).toEqual(before);

      expect(await outcomeOf(act(reportId, anotherModeratorId))).toBe("succeeded");
    });

    it.each(aboutThem)("%s is listed apart for them, without its details", async (_about, arrange) => {
      const reportId = await arrange();
      const { status } = await prisma.report.findUniqueOrThrow({ where: { id: reportId } });
      const list = async (callerId: string) =>
        PlatformReportMapper.toListResponseDto(await moderation.listReports(callerId, { eventId, status: [status] }));

      const own = await list(moderatorId);
      expect(own.items).toEqual([]);
      expect(own.aboutCaller).toEqual([expect.objectContaining({ id: reportId, waitsForAnotherModerator: true })]);
      expect(JSON.stringify(own)).not.toContain(reporterId);
      expect(JSON.stringify(own)).not.toContain(NOTE);

      const others = await list(anotherModeratorId);
      expect(others.aboutCaller).toEqual([]);
      expect(others.items).toEqual([expect.objectContaining({ id: reportId, reporterId, note: NOTE })]);
    });

    it("is announced before and after its 48-hour deadline, and still waits for another moderator", async () => {
      const filedAt = new Date("2020-01-01T00:00:00.000Z");
      const hoursLater = (hours: number) => new Date(filedAt.getTime() + hours * 60 * 60 * 1000);
      const reason = ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE;
      const reportId = await newReport({
        ...withSubject(moderatorId),
        reportedUserId: moderatorId,
        reason,
        createdAt: filedAt,
        removalDueAt: removalDueAtFor(reason, filedAt),
      });
      const announced = async (hours: number) => {
        logger.warn.mockClear();
        await alertRemovalDeadlines(prisma, logger as never, hoursLater(hours));
        const lines = logger.warn.mock.calls.map(
          ([line]: [{ event: string; reportId: string; severity: string }]) => line,
        );
        return lines.filter((line) => line.reportId === reportId).map((line) => [line.event, line.severity]);
      };

      expect(await announced(35)).toEqual([]);
      expect(await announced(36)).toEqual([["report.removal_due_soon", "page"]]);
      expect(await announced(48)).toEqual([["report.removal_overdue", "page"]]);
      // Waiting it out changes nothing for them: the deadline passed years ago.
      expect(await outcomeOf(moderation.openReport(reportId, moderatorId))).toBe("CANNOT_HANDLE_OWN_REPORT");
      expect(await outcomeOf(reports.resolveAsPlatform(reportId, moderatorId, "DISMISS"))).toBe(
        "CANNOT_RESOLVE_OWN_REPORT",
      );

      // Someone who is given the role can act at once.
      expect(await outcomeOf(moderation.openReport(reportId, await newModerator()))).toBe("succeeded");
    });

    it("changes nothing in what another report says of the event's cover", async () => {
      const aboutCover = await newReport(aboutEvent());
      await prisma.reportEvidence.create({
        data: { reportId: aboutCover, objectS3Key: "covers/reported", subjectUserId: memberId },
      });
      const hasAnotherCover = async () =>
        moderation.eventHasAnotherCover(await moderation.getReport(aboutCover), moderatorId);
      expect(await hasAnotherCover()).toBe(true);

      await addMember(prisma, eventId, moderatorId, AccessLevel.PARTICIPANT);
      await newReport({ reportedUserId: moderatorId });
      const ofTheirPhoto = await newReport({ ...aboutPhoto(), reportedUserId: null });
      await prisma.reportEvidence.create({ data: { reportId: ofTheirPhoto, subjectUserId: moderatorId } });

      expect(await hasAnotherCover()).toBe(true);
    });

    it("isn't one they filed, or one about somebody else in an event they organize", async () => {
      await organize(moderatorId);
      const filed = await newReport({ ...withSubject(memberId), reporterId: moderatorId });
      const aboutMember = await newReport(withSubject(memberId));

      for (const reportId of [filed, aboutMember]) {
        expect(await outcomeOf(moderation.openReport(reportId, moderatorId))).toBe("succeeded");
      }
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

    describe.each([
      ["about them", () => newReport({ reportedUserId: moderatorId })],
      [
        "about their photo",
        async () => {
          photoId = await createPhoto(prisma, eventId, moderatorId);
          return newReport({ ...aboutPhoto(), reportedUserId: moderatorId });
        },
      ],
      [
        "about a cover they set",
        async () => {
          const id = await newReport(aboutEvent());
          await prisma.reportEvidence.create({ data: { reportId: id, subjectUserId: moderatorId } });
          return id;
        },
      ],
      [
        "about the event, which they organized then",
        async () => {
          await organize(moderatorId);
          const id = await newReport(aboutEvent());
          await prisma.eventAccess.deleteMany({ where: { eventId, userId: moderatorId } });
          return id;
        },
      ],
    ] satisfies [string, () => Promise<string>][])("is an event with a report %s", (_about, arrange) => {
      const isTheirs = async (decide: Decision) => (await outcomeOf(decide(moderatorId))) === "CANNOT_DECIDE_OWN_CASE";

      it.each(eventDecisions)("that was dismissed: %s", async (_name, decide) => {
        const reportId = await arrange();
        expect(await isTheirs(decide)).toBe(true);
        expect(await outcomeOf(verdict(reportId, "DISMISS")(anotherModeratorId))).toBe("succeeded");

        expect(await outcomeOf(decide(moderatorId))).toBe("succeeded");
      });

      it.each([ReportStatus.ACTIONED, ReportStatus.TARGET_GONE])("unless it was closed as %s", async (status) => {
        const reportId = await arrange();
        await prisma.report.update({ where: { id: reportId }, data: { status, resolvedAt: new Date() } });

        for (const [, decide] of eventDecisions) expect(await isTheirs(decide)).toBe(true);
      });
    });

    it("is a report about somebody else in an event they organize", async () => {
      await organize(moderatorId);
      const reportId = await newReport();

      expect(await outcomeOf(reports.resolveAsPlatform(reportId, moderatorId, "DISMISS"))).toBe("succeeded");
    });

    it("is a report whose reporter's account was deleted", async () => {
      const reportId = await newReport({ reporterId: null });

      expect(await outcomeOf(reports.resolveAsPlatform(reportId, moderatorId, "DISMISS"))).toBe("succeeded");
    });
  });
});
