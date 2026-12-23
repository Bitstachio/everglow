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
import { isEventLeftToAnother } from "src/moderation/own-case";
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
    const calls = logger.info.mock.calls.concat(logger.warn.mock.calls) as [{ ownCase?: boolean }][];
    return calls
      .map(([line]) => line.ownCase)
      .filter((ownCase) => ownCase !== undefined)
      .at(-1);
  };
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
    it("waits for another moderator, who can decide it", async () => {
      const decide = await arrange();
      const before = await state();

      expect(await outcomeOf(decide(moderatorId))).toBe(code);
      expect(await state()).toEqual(before);

      expect(await outcomeOf(decide(anotherModeratorId))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(false);
    });

    it("is theirs to decide when they are the only moderator, and is logged as their own", async () => {
      await leaveNobodyElse();
      const decide = await arrange();

      expect(await outcomeOf(decide(moderatorId))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(true);
    });
  });

  // Who reported them must not show from whom they can act against (own-report-secrecy.db.spec.ts asks it of every route).
  describe("while a report about the moderator is open", () => {
    const suspend = (userId: string) => outcomeOf(enforcement.suspendUser(userId, moderatorId));

    it("is refused for every account alike, whatever would be said about it otherwise", async () => {
      await newReport({ reportedUserId: moderatorId });
      const suspended = await createUser(prisma, SUB_PREFIX);
      await prisma.user.update({ where: { id: suspended }, data: { suspendedAt: new Date() } });

      for (const userId of [reporterId, memberId, suspended, anotherModeratorId, moderatorId, randomUUID()]) {
        expect(await suspend(userId)).toBe("OWN_REPORT_WAITS");
      }
      // Nor does the log the other moderators read say whom they tried.
      expect(logger.info).not.toHaveBeenCalled();
      expect(await prisma.adminAuditEntry.count({ where: { actorId: moderatorId } })).toBe(0);
    });

    it("lets them suspend again once it is decided", async () => {
      const reportId = await newReport({ reportedUserId: moderatorId });
      await reports.resolveAsPlatform(reportId, anotherModeratorId, "DISMISS");

      expect(await suspend(reporterId)).toBe("succeeded");
      expect(loggedOwnCase()).toBe(false);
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

    it("marks every suspension as their own case when nobody else can act, not only the reporter's", async () => {
      await newReport({ reportedUserId: moderatorId });
      await leaveNobodyElse();

      for (const userId of [reporterId, memberId]) {
        expect(await suspend(userId)).toBe("succeeded");
        expect(loggedOwnCase()).toBe(true);
      }
      const entries = await prisma.adminAuditEntry.findMany({ where: { actorId: moderatorId } });
      expect(entries.map(({ ownCase }) => ownCase)).toEqual([true, true]);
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
      expect(loggedOwnCase()).toBe(false);
    });

    it("can't suspend them, nor be suspended by them", async () => {
      const suspend = (userId: string, callerId: string) => outcomeOf(enforcement.suspendUser(userId, callerId));

      expect(await suspend(anotherModeratorId, moderatorId)).toBe("CANNOT_SUSPEND_MODERATOR");
      expect(await suspend(moderatorId, anotherModeratorId)).toBe("CANNOT_SUSPEND_MODERATOR");
      expect(
        await prisma.user.count({ where: { suspendedAt: { not: null }, providerSub: { startsWith: SUB_PREFIX } } }),
      ).toBe(0);
    });
  });

  describe("a decision every moderator is part of", () => {
    const upheld = { status: ReportStatus.ACTIONED, resolvedAt: new Date() };
    const aboutBoth = async (state: Partial<Prisma.ReportUncheckedCreateInput>) => {
      await newReport({ reportedUserId: moderatorId, ...state });
      await newReport({ reportedUserId: anotherModeratorId, ...state });
    };
    const verdictOnTheEvent: Decision = async (callerId) => {
      const open = await prisma.report.findFirst({ where: { eventId, targetType: "EVENT", status: "OPEN" } });
      return reports.resolveAsPlatform(open?.id ?? (await newReport(aboutEvent())), callerId, "DISMISS");
    };
    const refusalOf = (decision: string) =>
      decision === "a verdict on the event" ? "CANNOT_RESOLVE_OWN_REPORT" : "CANNOT_DECIDE_OWN_CASE";
    const decisions: [string, Decision][] = [...eventDecisions, ["a verdict on the event", verdictOnTheEvent]];

    describe.each(decisions)("%s", (name, decide) => {
      it.each(["the first", "the second"])("is for %s of two who were both reported there", async (who) => {
        await aboutBoth(upheld);

        expect(await outcomeOf(decide(who === "the first" ? moderatorId : anotherModeratorId))).toBe("succeeded");
        expect(loggedOwnCase()).toBe(true);
      });

      it("is for a third one, who wasn't", async () => {
        await aboutBoth(upheld);
        const thirdModeratorId = await newModerator();

        expect(await outcomeOf(decide(moderatorId))).toBe(refusalOf(name));
        expect(await outcomeOf(decide(anotherModeratorId))).toBe(refusalOf(name));
        expect(await outcomeOf(decide(thirdModeratorId))).toBe("succeeded");
        expect(loggedOwnCase()).toBe(false);
      });

      it("is for the one who was reported there, not for the one who organizes it", async () => {
        await newReport({ reportedUserId: moderatorId, ...upheld });
        await organize(anotherModeratorId);

        expect(await outcomeOf(decide(anotherModeratorId))).toBe(refusalOf(name));
        expect(await outcomeOf(decide(moderatorId))).toBe("succeeded");
        expect(loggedOwnCase()).toBe(true);
      });

      it("waits for the open reports about both, which they decide for each other", async () => {
        await aboutBoth({});
        const [aboutThem, aboutTheOther] = reportIds.slice(-2);

        expect(await outcomeOf(decide(moderatorId))).toBe(refusalOf(name));
        expect(await outcomeOf(decide(anotherModeratorId))).toBe(refusalOf(name));
        expect(await outcomeOf(verdict(aboutTheOther, "DISMISS")(moderatorId))).toBe("succeeded");
        expect(await outcomeOf(verdict(aboutThem, "DISMISS")(anotherModeratorId))).toBe("succeeded");
        expect(await outcomeOf(decide(moderatorId))).toBe("succeeded");
      });

      it("waits for the open report about one of two, and stays theirs when the other one organizes it", async () => {
        const aboutThem = await newReport({ reportedUserId: moderatorId, reporterId: anotherModeratorId });
        await organize(anotherModeratorId);

        expect(await outcomeOf(decide(moderatorId))).toBe(refusalOf(name));
        expect(await outcomeOf(decide(anotherModeratorId))).toBe(refusalOf(name));
        expect(await outcomeOf(verdict(aboutThem, "DISMISS")(anotherModeratorId))).toBe("succeeded");
        expect(await outcomeOf(decide(anotherModeratorId))).toBe(refusalOf(name));
        expect(await outcomeOf(decide(moderatorId))).toBe("succeeded");
      });
    });

    // Every way each of two can be part of it. It waits only while one has an open report, and the other has one too or
    // organizes the event.
    it("is always somebody's to take", async () => {
      const parts: Record<string, (id: string) => Promise<unknown>> = {
        none: () => Promise.resolve(),
        organizes: (id) => organize(id),
        "filed a report on the event": (id) => newReport({ ...aboutEvent(), reporterId: id }),
        "was reported": (id) => newReport({ reportedUserId: id, ...upheld }),
        "is reported": (id) => newReport({ reportedUserId: id }),
        "organized it when it was reported": async (id) => {
          await organize(id);
          await newReport({ ...aboutEvent(), ...upheld, reporterId: null });
          await prisma.eventAccess.deleteMany({ where: { eventId, userId: id } });
        },
        "organized it, and that report is open": async (id) => {
          await organize(id);
          await newReport({ ...aboutEvent(), reporterId: null });
          await prisma.eventAccess.deleteMany({ where: { eventId, userId: id } });
        },
      };
      const isLeft = () =>
        Promise.all([moderatorId, anotherModeratorId].map((id) => isEventLeftToAnother(prisma, id, eventId)));
      const waited: string[] = [];
      const nobody: string[] = [];
      for (const [one, makeOne] of Object.entries(parts)) {
        for (const [other, makeOther] of Object.entries(parts)) {
          await makeOne(moderatorId);
          await makeOther(anotherModeratorId);
          if ((await isLeft()).every(Boolean)) {
            waited.push(`${one} / ${other}`);
            // Round by round, since a verdict on the event waits for the one on a member.
            for (const reportId of [...reportIds, ...reportIds]) {
              for (const id of [moderatorId, anotherModeratorId]) await outcomeOf(verdict(reportId, "DISMISS")(id));
            }
            if ((await isLeft()).every(Boolean)) nobody.push(`${one} / ${other}`);
          }
          await prisma.report.deleteMany({ where: { id: { in: reportIds.splice(0) } } });
          await prisma.eventAccess.deleteMany({
            where: { eventId, userId: { in: [moderatorId, anotherModeratorId] } },
          });
        }
      }

      const former = "organized it, and that report is open";
      expect(waited).toEqual([
        "organizes / is reported",
        "is reported / organizes",
        "is reported / is reported",
        `is reported / ${former}`,
        `${former} / is reported`,
      ]);
      expect(nobody).toEqual([]);
    });

    it("keeps an account for the one who didn't report it, until the report about them is decided", async () => {
      await newReport({ reporterId: moderatorId });
      const aboutTheOther = await newReport({ reportedUserId: anotherModeratorId });
      const suspend = (callerId: string) => outcomeOf(enforcement.suspendUser(memberId, callerId));

      expect(await suspend(anotherModeratorId)).toBe("OWN_REPORT_WAITS");
      expect(await suspend(moderatorId)).toBe("CANNOT_DECIDE_OWN_CASE");
      expect(await outcomeOf(verdict(aboutTheOther, "DISMISS")(moderatorId))).toBe("succeeded");
      expect(await suspend(moderatorId)).toBe("CANNOT_DECIDE_OWN_CASE");
      expect(await suspend(anotherModeratorId)).toBe("succeeded");
      expect(loggedOwnCase()).toBe(false);
    });

    it("keeps a removal for the one who didn't report the member, until the report about them is decided", async () => {
      const removal = verdict(await newReport({ reporterId: moderatorId }), "REMOVE_MEMBER");
      const aboutTheOther = await newReport({ reportedUserId: anotherModeratorId });

      expect(await outcomeOf(removal(anotherModeratorId))).toBe("OWN_REPORT_WAITS");
      expect(await outcomeOf(removal(moderatorId))).toBe("CANNOT_RESOLVE_OWN_REPORT");
      expect(await outcomeOf(verdict(aboutTheOther, "DISMISS")(moderatorId))).toBe("succeeded");
      expect(await outcomeOf(removal(moderatorId))).toBe("CANNOT_RESOLVE_OWN_REPORT");
      expect(await outcomeOf(removal(anotherModeratorId))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(false);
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
  });

  // What only a decision needs is kept from whoever has to leave it to another moderator, and from nobody else: they
  // send it back, so without it they could never decide.
  describe("what a decision on an event under review would delete, with its gallery closed", () => {
    const lookup = new EventLookupService(prisma as never, new EventPlanService(prisma as never), logger as never);
    const upheld = { status: ReportStatus.ACTIONED, resolvedAt: new Date() };
    const everyPhoto = { photos: 1, event: false };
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
    const theirOwn: [string, () => Promise<unknown>][] = [
      ["they organize", () => organize(moderatorId)],
      ["with an open report about them", () => newReport({ reportedUserId: moderatorId })],
      ["they reported", () => prisma.report.update({ where: { id: reportId }, data: { reporterId: moderatorId } })],
      ["with an upheld report about them", () => newReport({ reportedUserId: moderatorId, ...upheld })],
    ];
    const nobodyBetter: [string, () => Promise<unknown>][] = [
      ...theirOwn.map(([what, arrange]): [string, () => Promise<unknown>] => [
        `an event ${what}, as the only moderator`,
        async () => {
          await leaveNobodyElse();
          await arrange();
        },
      ]),
      [
        "an event in which both moderators were reported",
        async () => {
          await newReport({ reportedUserId: moderatorId, ...upheld });
          await newReport({ reportedUserId: anotherModeratorId, ...upheld });
        },
      ],
      [
        "an event in which they were reported, and which the other moderator organizes",
        async () => {
          await newReport({ reportedUserId: moderatorId, ...upheld });
          await organize(anotherModeratorId);
        },
      ],
    ];

    it.each(
      sentBack.flatMap(([does, act]) => nobodyBetter.map(([which, arrange]) => [does, which, arrange, act] as const)),
    )("lets them %s %s with just what their page showed", async (_does, _which, arrange, act) => {
      reportId = await newReport(aboutEvent());
      await arrange();
      const page = await pageOf(moderatorId);

      expect(page.event).toMatchObject({ lossIfRestored: everyPhoto, lossIfReviewEnds: everyPhoto });
      expect(page.event.newestEventReportAt).not.toBeNull();
      expect(page.report).toMatchObject({ loss: everyPhoto, newestTargetReportAt: page.event.newestEventReportAt });
      expect(await outcomeOf(act(moderatorId, page))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(true);
    });

    it.each(theirOwn)("isn't shown for an event %s while another moderator can decide", async (_which, arrange) => {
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
      expect((await pageOf(anotherModeratorId)).event).toMatchObject({ lossIfRestored: everyPhoto });
    });

    it("lets the last moderator suspend an event nobody is in, knowing that it goes", async () => {
      reportId = await newReport(aboutEvent());
      await newReport({ reportedUserId: moderatorId, ...upheld });
      await prisma.eventAccess.deleteMany({ where: { eventId } });
      // A review would keep it.
      await prisma.event.update({ where: { id: eventId }, data: { underReviewAt: null } });
      expect((await pageOf(moderatorId)).event.lossIfSuspended).toBeNull();
      await leaveNobodyElse();

      const { lossIfSuspended } = (await pageOf(moderatorId)).event;
      // Its photo goes without a suspension too: the gallery has closed.
      expect(lossIfSuspended).toEqual({ photos: 0, event: true });
      expect(await outcomeOf(enforcement.suspendEvent(eventId, moderatorId, lossIfSuspended!))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(true);
    });

    it("is shown on a report about them once nobody else can decide it", async () => {
      photoId = await createPhoto(prisma, eventId, moderatorId);
      await prisma.event.update({ where: { id: eventId }, data: { underReviewAt: null } });
      reportId = await newReport({ ...aboutPhoto(), reportedUserId: moderatorId });

      expect((await pageOf(moderatorId)).report).toEqual({ loss: null, newestTargetReportAt: null });
      await leaveNobodyElse();
      const { report } = await pageOf(moderatorId);
      expect(report).toEqual({ loss: everyPhoto, newestTargetReportAt: expect.any(Date) as Date });
      expect(await outcomeOf(reports.resolveAsPlatform(reportId, moderatorId, "DISMISS", undefined, report))).toBe(
        "succeeded",
      );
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

  describe("a moderator who filed a report about another one", () => {
    it("decides it when the two are alone, and the other one doesn't", async () => {
      const reportId = await newReport({ reporterId: anotherModeratorId, reportedUserId: moderatorId });

      expect(await outcomeOf(moderation.openReport(reportId, moderatorId))).toBe("CANNOT_HANDLE_OWN_REPORT");
      expect(await outcomeOf(reports.resolveAsPlatform(reportId, moderatorId, "DISMISS"))).toBe(
        "CANNOT_RESOLVE_OWN_REPORT",
      );

      expect(await outcomeOf(moderation.openReport(reportId, anotherModeratorId))).toBe("succeeded");
      expect(await outcomeOf(reports.resolveAsPlatform(reportId, anotherModeratorId, "DISMISS"))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(true);
    });

    it("leaves it to a third one, who is no part of it", async () => {
      const thirdModeratorId = await newModerator();
      const reportId = await newReport({ reporterId: anotherModeratorId, reportedUserId: moderatorId });

      expect(await outcomeOf(reports.resolveAsPlatform(reportId, anotherModeratorId, "DISMISS"))).toBe(
        "CANNOT_RESOLVE_OWN_REPORT",
      );
      expect(await outcomeOf(reports.resolveAsPlatform(reportId, thirdModeratorId, "DISMISS"))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(false);
    });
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

    it.each(everyAction)("%s is %s by another moderator, not by them", async (_about, _done, arrange, act) => {
      const reportId = await arrange();
      const before = await state();

      expect(await outcomeOf(act(reportId, moderatorId))).toBe("CANNOT_HANDLE_OWN_REPORT");
      expect(await state()).toEqual(before);
      expect(loggedOwnCase()).toBeUndefined();

      expect(await outcomeOf(act(reportId, anotherModeratorId))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(false);
    });

    it.each(everyAction)("%s is %s by them when nobody else can, and logged", async (_about, _done, arrange, act) => {
      await leaveNobodyElse();
      const reportId = await arrange();

      expect(await outcomeOf(act(reportId, moderatorId))).toBe("succeeded");
      expect(loggedOwnCase()).toBe(true);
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

      await leaveNobodyElse();
      expect((await list(moderatorId)).aboutCaller).toEqual([
        expect.objectContaining({ id: reportId, waitsForAnotherModerator: false }),
      ]);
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
        expect(loggedOwnCase()).toBe(false);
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
        expect(loggedOwnCase()).toBe(false);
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
      expect(loggedOwnCase()).toBe(false);
    });
  });
});
