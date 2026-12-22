/**
 * The permanent audit log against a real Postgres (docs/moderation.md §8): an
 * action and its entry are saved together, nothing is shown that isn't
 * recorded, and an entry outlives what it names and can't be changed. Opt-in
 * locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * holding no moderators. It creates its own users and events and deletes them
 * afterwards. Its entries stay: nothing may delete one. S3, push notifications
 * and the logger are stubs.
 */
import { Readable } from "node:stream";
import {
  AccessLevel,
  AdminAuditAction,
  PlatformRole,
  Prisma,
  PrismaClient,
  ReportReason,
  ReportTargetType,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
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
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|audit|";
const NOT_SAVED = "the entry could not be saved";

/** The client, with every audit entry failing to save. */
const withoutAudit = (client: PrismaClient): unknown =>
  client.$extends({
    query: { adminAuditEntry: { create: () => Promise.reject(new Error(NOT_SAVED)) } },
  });

describeDbSuite("admin audit log")("the admin audit log against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const eventIds: string[] = [];
  let eventId: string;
  let moderatorId: string;
  let memberId: string;
  let reporterId: string;
  let photoId: string;
  let evidenceBody: Readable;

  const s3 = {
    copyObject: jest.fn().mockResolvedValue({ sha256: null }),
    deleteObject: jest.fn().mockResolvedValue(undefined),
    getObjectStream: jest.fn(() => {
      evidenceBody = Readable.from([Buffer.from("jpeg")]);
      return Promise.resolve({ body: evidenceBody });
    }),
  };
  const config = { getOrThrow: () => 365 };

  /** The services as the API wires them, on this client. */
  const servicesOn = (client: unknown) => {
    const evidence = new EvidenceService(
      client as never,
      s3 as never,
      config as never,
      logger as never,
      { removeCopies: () => Promise.resolve([]), findReportsWithCopiesLeft: () => Promise.resolve([]) } as never,
    );
    const purge = { purgeObjects: jest.fn() };
    const notifications = { notify: jest.fn().mockResolvedValue(0), kick: jest.fn() };
    return {
      reports: new ReportsService(
        client as never,
        new AbilityFactory(client as never),
        new PhotoVisibilityService(client as never),
        s3 as never,
        purge as never,
        evidence,
        notifications as never,
        config as never,
        logger as never,
      ),
      moderation: new PlatformModerationService(client as never, s3 as never, evidence, logger as never),
    };
  };
  type Services = ReturnType<typeof servicesOn>;

  const newReport = async (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        reporterId,
        targetType: ReportTargetType.PHOTO,
        photoId,
        reportedUserId: memberId,
        reason: ReportReason.OTHER,
        note: "a note nobody may copy",
        evidence: { create: { objectS3Key: `photos/${photoId}`, subjectUserId: memberId } },
        ...data,
      },
    });
    return id;
  };
  const entriesOf = (where: Prisma.AdminAuditEntryWhereInput = { actorId: moderatorId }) =>
    prisma.adminAuditEntry.findMany({ where });

  /** Everything an action could change, to tell that it changed nothing. */
  const snapshot = async () => [
    await prisma.event.findMany({ where: { id: eventId }, include: { eventAccesses: true, bans: true } }),
    await prisma.report.findMany({ where: { eventId }, orderBy: { id: "asc" } }),
    await prisma.photo.findMany({ where: { eventId } }),
    await prisma.user.findMany({ where: { id: { in: [memberId, moderatorId] } }, orderBy: { id: "asc" } }),
  ];

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    // Another suite's leftover would count as a moderator who can act.
    expect(await prisma.user.count({ where: { platformRole: { not: null } } })).toBe(0);
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    eventId = await createEvent(prisma, { coverS3Key: "event-covers/db-test", underReviewAt: new Date() });
    eventIds.push(eventId);
    moderatorId = await createUser(prisma, SUB_PREFIX);
    await prisma.user.update({ where: { id: moderatorId }, data: { platformRole: PlatformRole.MODERATOR } });
    reporterId = await createUser(prisma, SUB_PREFIX);
    memberId = await createUser(prisma, SUB_PREFIX);
    await addMember(prisma, eventId, await createUser(prisma, SUB_PREFIX), AccessLevel.ORGANIZER);
    await addMember(prisma, eventId, reporterId, AccessLevel.PARTICIPANT);
    await addMember(prisma, eventId, memberId, AccessLevel.PARTICIPANT);
    photoId = await createPhoto(prisma, eventId, memberId);
  });

  afterEach(() => cleanUp(prisma, eventIds.splice(0), SUB_PREFIX));
  afterAll(() => prisma.$disconnect());

  type Entry = { reportId?: string; targetUserId?: string; details?: object };
  type Case = [AdminAuditAction, () => Promise<{ act: (services: Services) => Promise<unknown>; entry: Entry }>];

  const until = new Date(Date.now() + 30 * 24 * 60 * 60_000);
  const verdict =
    (action: "DISMISS" | "REMOVE_PHOTO" | "REMOVE_MEMBER", reportId: string) =>
    ({ reports }: Services) =>
      reports.resolveAsPlatform(reportId, moderatorId, action);

  const changes: Case[] = [
    [
      "REPORT_DISMISSED",
      async () => {
        const reportId = await newReport();
        await newReport({ reporterId: null });
        return {
          act: verdict("DISMISS", reportId),
          entry: { reportId, details: { closedReports: 2, deletedPhotos: 0, reviewLifted: false } },
        };
      },
    ],
    [
      "REPORT_PHOTO_REMOVED",
      async () => {
        const reportId = await newReport();
        return {
          act: verdict("REMOVE_PHOTO", reportId),
          entry: { reportId, details: { closedReports: 1, deletedPhotos: 1, reviewLifted: false } },
        };
      },
    ],
    [
      "REPORT_MEMBER_REMOVED",
      async () => {
        const reportId = await newReport({ targetType: ReportTargetType.MEMBER, photoId: null });
        return {
          act: verdict("REMOVE_MEMBER", reportId),
          entry: {
            reportId,
            targetUserId: memberId,
            details: { closedReports: 1, deletedPhotos: 0, reviewLifted: false },
          },
        };
      },
    ],
    [
      "REPORT_HOLD_SET",
      async () => {
        const reportId = await newReport();
        return {
          act: ({ moderation }) => moderation.setHold(reportId, moderatorId, until, "LEGAL"),
          entry: { reportId, details: { holdUntil: until.toISOString(), holdReason: "LEGAL" } },
        };
      },
    ],
    [
      "REPORT_HOLD_RELEASED",
      async () => {
        const reportId = await newReport({ holdUntil: until, holdReason: "LEGAL" });
        return {
          act: ({ moderation }) => moderation.releaseHold(reportId, moderatorId),
          entry: { reportId, details: { holdUntil: null } },
        };
      },
    ],
    [
      "REPORT_AUTHORITY_REPORTED",
      async () => {
        const reportId = await newReport();
        const submittedAt = new Date("2026-12-01T00:00:00.000Z");
        return {
          act: ({ moderation }) => moderation.recordAuthorityReport(reportId, moderatorId, "CT-12345", submittedAt),
          entry: {
            reportId,
            details: { authorityReportedAt: submittedAt.toISOString(), holdUntil: "2027-12-01T00:00:00.000Z" },
          },
        };
      },
    ],
  ];

  describe.each(changes)("%s", (action, prepare) => {
    it("is saved with the change, holding ids and facts only", async () => {
      const { act, entry } = await prepare();
      const before = await snapshot();

      await act(servicesOn(prisma));

      expect(await snapshot()).not.toEqual(before);
      expect(await entriesOf()).toEqual([
        {
          id: expect.any(String) as string,
          createdAt: expect.any(Date) as Date,
          actorId: moderatorId,
          action,
          eventId,
          reportId: null,
          targetUserId: null,
          details: null,
          ownCase: false,
          ...entry,
        },
      ]);
    });

    it("changes nothing when the entry can't be saved", async () => {
      const { act } = await prepare();
      const before = await snapshot();

      await expect(act(servicesOn(withoutAudit(prisma)))).rejects.toThrow(NOT_SAVED);

      expect(await snapshot()).toEqual(before);
      expect(await entriesOf()).toEqual([]);
      expect(logger.info).not.toHaveBeenCalled();
      expect(s3.deleteObject).not.toHaveBeenCalled();
    });
  });

  describe("looking", () => {
    it("records opening a report and its evidence", async () => {
      const reportId = await newReport();
      const { moderation } = servicesOn(prisma);

      const look = { reportId, eventId, targetUserId: null, details: null };

      await moderation.openReport(reportId, moderatorId);
      expect(await entriesOf()).toMatchObject([{ ...look, action: "REPORT_VIEWED" }]);

      await moderation.openEvidence(reportId, moderatorId);
      // Both may be saved in the same millisecond, so ask for the second by its action.
      expect(await entriesOf({ actorId: moderatorId, action: "REPORT_EVIDENCE_VIEWED" })).toMatchObject([look]);
      expect(await entriesOf()).toHaveLength(2);
    });

    it("shows neither when the look can't be recorded", async () => {
      const reportId = await newReport();
      const { moderation } = servicesOn(withoutAudit(prisma));

      await expect(moderation.openReport(reportId, moderatorId)).rejects.toThrow(NOT_SAVED);
      await expect(moderation.openEvidence(reportId, moderatorId)).rejects.toThrow(NOT_SAVED);

      expect(evidenceBody.destroyed).toBe(true);
    });
  });

  it("records a refused action nowhere", async () => {
    const reportId = await newReport({ reporterId: moderatorId });
    const other = await createUser(prisma, SUB_PREFIX);
    await prisma.user.update({ where: { id: other }, data: { platformRole: PlatformRole.ADMIN } });

    await expect(servicesOn(prisma).reports.resolveAsPlatform(reportId, moderatorId, "DISMISS")).rejects.toMatchObject({
      code: "CANNOT_RESOLVE_OWN_REPORT",
    });

    expect(await entriesOf()).toEqual([]);
  });

  it("marks a moderator's own case", async () => {
    const reportId = await newReport({ reporterId: moderatorId });

    await servicesOn(prisma).reports.resolveAsPlatform(reportId, moderatorId, "DISMISS");

    expect(await entriesOf()).toMatchObject([{ reportId, ownCase: true }]);
  });

  describe("an entry", () => {
    const written = async () => {
      const reportId = await newReport({ targetType: ReportTargetType.MEMBER, photoId: null });
      await servicesOn(prisma).reports.resolveAsPlatform(reportId, moderatorId, "REMOVE_MEMBER");
      return entriesOf();
    };

    it("outlives the report, the event, the account and the moderator it names, unchanged", async () => {
      const before = await written();

      await prisma.report.deleteMany({ where: { eventId } });
      await prisma.event.delete({ where: { id: eventId } });
      await prisma.user.deleteMany({ where: { id: { in: [memberId, moderatorId] } } });

      expect(before).toHaveLength(1);
      expect(await entriesOf()).toEqual(before);
    });

    it.each<[string, () => Promise<unknown>]>([
      [
        "changed",
        () => prisma.adminAuditEntry.updateMany({ where: { actorId: moderatorId }, data: { ownCase: true } }),
      ],
      ["deleted", () => prisma.adminAuditEntry.deleteMany({ where: { actorId: moderatorId } })],
      ["emptied out with the table", () => prisma.$executeRaw`TRUNCATE "AdminAuditEntry"`],
    ])("can't be %s", async (_what, change) => {
      const before = await written();

      await expect(change()).rejects.toThrow("append-only");

      expect(await entriesOf()).toEqual(before);
    });
  });
});
