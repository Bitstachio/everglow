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
  AccountDeletionPhotoPolicy,
  AdminAuditAction,
  PlatformRole,
  Prisma,
  PrismaClient,
  ReportReason,
  ReportTargetType,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { ApiException } from "src/common/errors/api.exception";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { AccountPictureService } from "src/moderation/platform/account-picture.service";
import { coverVersionOf } from "src/moderation/platform/event-covers";
import { pictureVersionOf } from "src/moderation/platform/profile-pictures";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { PlatformUpholdService } from "src/moderation/platform/platform-uphold.service";
import { ReportsService } from "src/moderation/reports.service";
import { AccountDeletionReconcilerService } from "src/users/account-deletion-reconciler.service";
import { hashProviderSub } from "src/users/deleted-provider-sub";
import {
  accountAsShown,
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
    const notifications = {
      notify: jest.fn().mockResolvedValue(0),
      notifyPhotoRemoved: jest.fn().mockResolvedValue(0),
      kick: jest.fn(),
    };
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
      uphold: new PlatformUpholdService(client as never, logger as never),
      moderation: new PlatformModerationService(client as never, s3 as never, evidence, logger as never),
      enforcement: new PlatformEnforcementService(
        client as never,
        s3 as never,
        evidence,
        purge as never,
        logger as never,
      ),
      deletion: accountDeletionOn(client, logger).platform,
      pictures: new AccountPictureService(client as never, s3 as never, purge as never, logger as never),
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
    await prisma.user.findMany({
      where: { id: { in: [memberId, moderatorId] } },
      include: { details: true },
      orderBy: { id: "asc" },
    }),
    await prisma.deletedProviderSub.findMany({ where: { formerUserId: memberId } }),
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

  type Entry = { reportId?: string; eventId?: null; targetUserId?: string; details?: object };
  type Case = [AdminAuditAction, () => Promise<{ act: (services: Services) => Promise<unknown>; entry: Entry }>];

  const aboutEvent = () => ({ targetType: ReportTargetType.EVENT, photoId: null, reportedUserId: null });
  const organizedAlone = async (userId: string) => {
    const id = await createEvent(prisma);
    await addMember(prisma, id, userId, AccessLevel.ORGANIZER);
    return id;
  };
  /** Gives the member a profile picture, and says which the page would show. */
  const withPicture = async () => {
    const avatarS3Key = `avatars/${memberId}/db-test`;
    await prisma.userDetails.update({ where: { userId: memberId }, data: { avatarS3Key } });
    return pictureVersionOf(avatarS3Key)!;
  };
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
      "REPORT_UPHELD",
      async () => {
        const reportId = await newReport({
          targetType: ReportTargetType.MEMBER,
          photoId: null,
          reason: ReportReason.CHILD_SAFETY,
        });
        await prisma.user.update({ where: { id: memberId }, data: { suspendedAt: new Date() } });
        return {
          act: ({ uphold }) => uphold.uphold(reportId, moderatorId),
          entry: { reportId, details: { closedReason: "ACCOUNT_SUSPENDED", authorityReported: false } },
        };
      },
    ],
    [
      "REPORT_HOLD_SET",
      async () => {
        const reportId = await newReport();
        return {
          act: async ({ moderation }) =>
            moderation.setHold(reportId, moderatorId, until, "LEGAL", await reportAsShown(prisma, reportId)),
          entry: { reportId, details: { holdUntil: until.toISOString(), holdReason: "LEGAL" } },
        };
      },
    ],
    [
      "REPORT_HOLD_RELEASED",
      async () => {
        const reportId = await newReport({ holdUntil: until, holdReason: "LEGAL" });
        return {
          act: async ({ moderation }) =>
            moderation.releaseHold(reportId, moderatorId, await reportAsShown(prisma, reportId)),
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
          act: ({ moderation }) =>
            moderation.recordAuthorityReport(
              reportId,
              moderatorId,
              "CT-12345",
              { authorityReference: null, authorityReportedAt: null },
              submittedAt,
            ),
          entry: {
            reportId,
            details: {
              authorityReportedAt: submittedAt.toISOString(),
              holdUntil: "2027-12-01T00:00:00.000Z",
              referenceReplaced: false,
            },
          },
        };
      },
    ],
    [
      "EVENT_EDITED",
      () =>
        Promise.resolve({
          act: ({ enforcement }) => enforcement.editEvent(eventId, moderatorId, "Renamed", { title: "Db test" }),
          entry: { details: { titleChanged: true } },
        }),
    ],
    [
      "EVENT_COVER_REMOVED",
      () => {
        const coverVersion = coverVersionOf("event-covers/db-test")!;
        return Promise.resolve({
          act: ({ enforcement }) => enforcement.removeCover(eventId, moderatorId, coverVersion),
          entry: { details: { coverVersion } },
        });
      },
    ],
    [
      "EVENT_SUSPENDED",
      async () => {
        await newReport(aboutEvent());
        return {
          act: ({ enforcement }) => enforcement.suspendEvent(eventId, moderatorId),
          entry: { details: { closedReports: 1 } },
        };
      },
    ],
    [
      "EVENT_RESTORED",
      async () => {
        await newReport(aboutEvent());
        return {
          act: async ({ enforcement }) =>
            enforcement.restoreEvent(eventId, moderatorId, await eventAsShown(prisma, eventId, "RESTORE")),
          entry: { details: { closedReports: 1, galleryClosesAt: null } },
        };
      },
    ],
    [
      "EVENT_REVIEW_LIFTED",
      () =>
        Promise.resolve({
          act: async ({ moderation }) =>
            moderation.liftReview(eventId, moderatorId, await eventAsShown(prisma, eventId, "END_REVIEW")),
          entry: {},
        }),
    ],
    [
      "EVENT_DELETED",
      async () => {
        await newReport();
        return {
          act: ({ enforcement }) => enforcement.deleteEvent(eventId, moderatorId),
          entry: { details: { closedReports: 1, deletedPhotos: 1 } },
        };
      },
    ],
    [
      "ACCOUNT_SUSPENDED",
      async () => {
        await newReport({ targetType: ReportTargetType.MEMBER, photoId: null });
        eventIds.push(await organizedAlone(memberId));
        return {
          act: ({ enforcement }) => enforcement.suspendUser(memberId, moderatorId),
          entry: { eventId: null, targetUserId: memberId, details: { closedReports: 1, suspendedEvents: 1 } },
        };
      },
    ],
    [
      "ACCOUNT_UNSUSPENDED",
      async () => {
        await prisma.user.update({ where: { id: memberId }, data: { suspendedAt: new Date() } });
        return {
          act: async ({ enforcement }) =>
            enforcement.unsuspendUser(memberId, moderatorId, await accountAsShown(prisma, memberId)),
          entry: { eventId: null, targetUserId: memberId },
        };
      },
    ],
    [
      "ACCOUNT_DELETED",
      () =>
        Promise.resolve({
          act: ({ deletion }) => deletion.deleteUser(memberId, moderatorId, AccountDeletionPhotoPolicy.KEEP),
          entry: { eventId: null, targetUserId: memberId },
        }),
    ],
    [
      "ACCOUNT_PICTURE_REMOVED",
      async () => {
        const pictureVersion = await withPicture();
        return {
          act: ({ pictures }) => pictures.remove(memberId, moderatorId, pictureVersion),
          entry: { eventId: null, targetUserId: memberId, details: { pictureVersion } },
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

    it("records opening a profile picture, and opens none when it can't", async () => {
      const pictureVersion = await withPicture();

      await expect(
        servicesOn(withoutAudit(prisma)).pictures.open(memberId, moderatorId, pictureVersion),
      ).rejects.toThrow(NOT_SAVED);
      expect(evidenceBody.destroyed).toBe(true);
      expect(await entriesOf()).toEqual([]);

      await servicesOn(prisma).pictures.open(memberId, moderatorId, pictureVersion);
      expect(await entriesOf()).toMatchObject([
        { action: "ACCOUNT_PICTURE_VIEWED", targetUserId: memberId, eventId: null, details: { pictureVersion } },
      ]);
    });

    it("shows neither when the look can't be recorded", async () => {
      const reportId = await newReport();
      const { moderation } = servicesOn(withoutAudit(prisma));

      await expect(moderation.openReport(reportId, moderatorId)).rejects.toThrow(NOT_SAVED);
      await expect(moderation.openEvidence(reportId, moderatorId)).rejects.toThrow(NOT_SAVED);

      expect(evidenceBody.destroyed).toBe(true);
    });
  });

  describe("deleting an account for the person it belongs to", () => {
    const { KEEP, DELETE } = AccountDeletionPhotoPolicy;
    const exists = async () => (await prisma.user.count({ where: { id: memberId } })) === 1;

    it("has one entry when it stops halfway and the hourly job finishes it", async () => {
      const { auth0, preflight, outbox, users, platform } = accountDeletionOn(prisma, logger);
      auth0.deleteUser.mockRejectedValueOnce(new Error("Auth0 is down"));

      await expect(platform.deleteUser(memberId, moderatorId, DELETE)).rejects.toThrow("Auth0 is down");
      expect(await exists()).toBe(true);
      expect(await entriesOf()).toMatchObject([{ action: "ACCOUNT_DELETED", targetUserId: memberId, details: null }]);

      // As old as the job waits for.
      const deletionStartedAt = new Date(Date.now() - 60 * 60_000);
      await prisma.user.update({ where: { id: memberId }, data: { deletionStartedAt } });
      const limits: Record<string, number> = { "users.accountDeletionReconcilerStuckAfterHours": 24 };
      const job = new AccountDeletionReconcilerService(
        prisma as never,
        users,
        preflight as never,
        outbox as never,
        { getOrThrow: (key: string) => limits[key] ?? 5 } as never,
        logger as never,
      );
      await job.reconcilePendingDeletions();

      expect(await exists()).toBe(false);
      expect(await entriesOf()).toHaveLength(1);
    });

    it("has one entry when it takes more than one request, and none when the person had started it", async () => {
      const { auth0, platform } = accountDeletionOn(prisma, logger);
      auth0.deleteUser.mockRejectedValueOnce(new Error("Auth0 is down"));
      await expect(platform.deleteUser(memberId, moderatorId, KEEP)).rejects.toThrow("Auth0 is down");
      await platform.deleteUser(memberId, moderatorId, KEEP);
      expect(await exists()).toBe(false);
      expect(await entriesOf()).toHaveLength(1);

      const person = await createUser(prisma, SUB_PREFIX);
      await prisma.user.update({ where: { id: person }, data: { deletionStartedAt: new Date() } });
      await platform.deleteUser(person, moderatorId, KEEP);
      expect(await prisma.user.count({ where: { id: person } })).toBe(0);
      expect(await entriesOf()).toHaveLength(1);
    });

    it("has no entry when it could not finish, or somebody else's request is deleting the account", async () => {
      const { preflight, platform } = accountDeletionOn(prisma, logger);
      preflight.assertCanFinish.mockRejectedValueOnce(new ApiException("ACCOUNT_DELETION_UNAVAILABLE"));
      expect(await outcomeOf(platform.deleteUser(memberId, moderatorId, KEEP))).toBe("ACCOUNT_DELETION_UNAVAILABLE");

      const deletionClaimedUntil = new Date(Date.now() + 60_000);
      await prisma.user.update({
        where: { id: memberId },
        data: { deletionStartedAt: new Date(), deletionClaimedUntil },
      });
      expect(await outcomeOf(platform.deleteUser(memberId, moderatorId, KEEP))).toBe("succeeded");

      expect(await exists()).toBe(true);
      expect(await entriesOf()).toEqual([]);
    });

    it("leaves the reports and holds on the person as their own deletion does", async () => {
      const { users, platform } = accountDeletionOn(prisma, logger);
      const upheld = {
        status: "ACTIONED",
        closedReason: "PHOTO_REMOVED",
        closedByRole: "PLATFORM",
        resolvedAt: new Date(),
      } as const;
      const reportsAfter = async (remove: (id: string) => Promise<void>) => {
        const person = await createUser(prisma, SUB_PREFIX);
        await addMember(prisma, eventId, person, AccessLevel.PARTICIPANT);
        const theirPhoto = await createPhoto(prisma, eventId, person);
        const evidence = { create: { objectS3Key: "photos/theirs", subjectUserId: person, subjectUsername: "them" } };
        const onPhoto = { photoId: theirPhoto, reportedUserId: person, evidence };
        const ids = [
          await newReport({ ...onPhoto, reason: ReportReason.CHILD_SAFETY, queue: "PLATFORM", escalatedAt: until }),
          await newReport({ targetType: ReportTargetType.MEMBER, photoId: null, reportedUserId: person }),
          await newReport({ ...onPhoto, ...upheld, holdUntil: until, holdReason: "LAW_ENFORCEMENT" }),
        ];
        await remove(person);
        expect(await prisma.user.count({ where: { id: person } })).toBe(0);
        const left = await prisma.report.findMany({ where: { id: { in: ids } }, include: { evidence: true } });
        return ids.map((id) => {
          const { evidence: kept, ...report } = left.find((one) => one.id === id)!;
          const { status, queue, closedReason, escalationReasons, reportedUserId, holdUntil, holdReason } = report;
          return {
            ...{ status, queue, closedReason, escalationReasons, reportedUserId, holdUntil, holdReason },
            photoIsGone: report.photoId === null,
            evidence: kept && { isTheirs: kept.subjectUserId === person, username: kept.subjectUsername },
          };
        });
      };

      for (const photos of [KEEP, DELETE]) {
        const byStaff = await reportsAfter((id) => platform.deleteUser(id, moderatorId, photos));
        expect(byStaff).toEqual(await reportsAfter((id) => users.remove(id, photos)));
        expect(byStaff[2]).toMatchObject({ holdUntil: until, holdReason: "LAW_ENFORCEMENT" });
      }
    });
  });

  describe("lifting the suspension of an account that has been deleted", () => {
    /** Deletes the suspended member, leaving the tombstone the deletion would. */
    const deleteSuspended = async () => {
      const { providerSub } = await prisma.user.findUniqueOrThrow({ where: { id: memberId } });
      await prisma.user.delete({ where: { id: memberId } });
      await prisma.deletedProviderSub.create({
        data: { providerSubHash: hashProviderSub(providerSub), formerUserId: memberId, suspendedAt: new Date() },
      });
      return providerSub;
    };

    afterEach(() => prisma.deletedProviderSub.deleteMany({ where: { formerUserId: memberId } }));

    it("is saved together with the change to what the deletion left", async () => {
      await deleteSuspended();
      const before = await snapshot();

      await expect(
        servicesOn(withoutAudit(prisma)).enforcement.unsuspendUser(
          memberId,
          moderatorId,
          await accountAsShown(prisma, memberId),
        ),
      ).rejects.toThrow(NOT_SAVED);
      expect(await snapshot()).toEqual(before);

      await servicesOn(prisma).enforcement.unsuspendUser(memberId, moderatorId, await accountAsShown(prisma, memberId));
      expect(await entriesOf()).toMatchObject([{ action: "ACCOUNT_UNSUSPENDED", targetUserId: memberId }]);
    });

    it("names the person's new account only, never that it was theirs before", async () => {
      const providerSub = await deleteSuspended();
      // Taken off the tombstone at the sign-in that made the new account.
      await prisma.deletedProviderSub.updateMany({ where: { formerUserId: memberId }, data: { suspendedAt: null } });
      const successor = await createUser(prisma, SUB_PREFIX);
      await prisma.user.update({
        where: { id: successor },
        data: { providerSub, suspendedAt: new Date(Date.now() - 60 * 60_000) },
      });

      await servicesOn(prisma).enforcement.unsuspendUser(memberId, moderatorId, await accountAsShown(prisma, memberId));

      const entries = await entriesOf();
      expect(entries).toMatchObject([{ action: "ACCOUNT_UNSUSPENDED", targetUserId: successor }]);
      expect(JSON.stringify(entries)).not.toContain(memberId);
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "user.unsuspended", userId: successor, formerUserId: memberId }),
        expect.any(String),
      );
    });
  });

  it("records nothing when there was nothing to do", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { suspendedAt: new Date(), underReviewAt: null } });
    const { enforcement, moderation } = servicesOn(prisma);

    await enforcement.suspendEvent(eventId, moderatorId);
    await moderation.liftReview(eventId, moderatorId, await eventAsShown(prisma, eventId, "END_REVIEW"));
    await prisma.event.update({ where: { id: eventId }, data: { suspendedAt: null } });
    await enforcement.restoreEvent(eventId, moderatorId, await eventAsShown(prisma, eventId, "RESTORE"));
    await enforcement.unsuspendUser(memberId, moderatorId, await accountAsShown(prisma, memberId));

    expect(await entriesOf()).toEqual([]);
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
