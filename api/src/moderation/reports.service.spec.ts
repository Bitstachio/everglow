import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test, TestingModule } from "@nestjs/testing";
import {
  AccessLevel,
  Event,
  EventAccess,
  NotificationType,
  Photo,
  Prisma,
  PrismaClient,
  Report,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { AbilityFactory } from "src/casl/ability.factory";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { encodeKeysetCursor } from "src/common/pagination/keyset-cursor";
import { PrismaService } from "src/prisma/prisma.service";
import { NotificationsService } from "src/notifications/notifications.service";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { UserWithDetails } from "src/users/users.types";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
import {
  DEFAULT_REPORT_DAILY_LIMIT,
  NOT_JUDGED_ON_ITS_OWN,
  REPORT_DISMISSAL_COOLDOWN_DAYS,
  REPORT_HIDE_THRESHOLD,
  SMALL_EVENT_REPORT_HIDE_THRESHOLD,
  STALE_REPORT_AFTER_HOURS,
} from "./moderation.constants";
import { PhotoVisibilityService } from "./photo-visibility.service";
import { NOT_REPLACED } from "./replaced-reports";
import { ReportsService } from "./reports.service";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { buildEvidenceServiceMock, EvidenceServiceMock } from "src/moderation/evidence/testing/evidence-service.mock";
import type * as PlatformTeamMock from "./testing/platform-team.mock";

jest.mock("./platform-team", () =>
  jest.requireActual<typeof PlatformTeamMock>("./testing/platform-team.mock").platformTeamMock(),
);

// An original and the image processor's two renditions of it, deleted in one batch.
const withDerivatives = (key: string): string[] => [key, `derived/${key}/thumb.webp`, `derived/${key}/large.jpg`];

describe("ReportsService", () => {
  let evidenceService: EvidenceServiceMock;
  let service: ReportsService;
  let prisma: DeepMockProxy<PrismaClient>;
  let photoVisibilityService: { isVisibleTo: jest.Mock };
  let s3Service: { deleteObject: jest.Mock; deleteObjects: jest.Mock };
  let photoPurgeService: { purgeObjects: jest.Mock };
  let notifications: {
    notify: jest.Mock;
    notifyReportToCheck: jest.Mock;
    notifyPhotoRemoved: NotificationsService["notifyPhotoRemoved"];
    kick: jest.Mock;
  };
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock; debug: jest.Mock };

  const callerId = "11111111-1111-1111-1111-111111111111";
  const uploaderId = "22222222-2222-2222-2222-222222222222";
  const eventId = "66666666-6666-6666-6666-666666666666";
  const photoId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const reportId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
  const now = new Date("2026-06-10T12:00:00.000Z");

  const callerWithoutDetails: UserWithDetails = {
    id: callerId,
    providerSub: "auth0|caller",
    deletionStartedAt: null,
    auth0DeletedAt: null,
    deletionPhotoPolicy: null,
    deletionAttempts: 0,
    deletionClaimedUntil: null,
    termsAcceptedAt: null,
    suspendedAt: null,
    createdAt: now,
    updatedAt: now,
    details: null,
  };

  const callerWithDetails: UserWithDetails = {
    ...callerWithoutDetails,
    details: {
      id: "33333333-3333-3333-3333-333333333333",
      userId: callerId,
      username: "caller",
      name: "Caller",
      avatarS3Key: null,
      avatarSha256: null,
      createdAt: now,
      updatedAt: now,
    },
  };

  const event: Event = {
    id: eventId,
    title: "Summer BBQ",
    description: null,
    date: new Date("2026-08-15T18:00:00.000Z"),
    timezone: "UTC",
    creatorId: uploaderId,
    invitationUrl: "invite-token",
    coverS3Key: null,
    coverSha256: null,
    coverUpdatedById: null,
    underReviewAt: null,
    suspendedAt: null,
    planId: "f0000000-0000-4000-8000-000000000001",
    bonusStorageBytes: 0n,
    galleryWindowDays: null,
    galleryOpensAt: new Date("2026-08-15T18:00:00.000Z"),
    galleryClosesAt: null,
    galleryClosedAt: null,
    galleryEmptiedAt: null,
    deactivatedAt: null,
    deactivatedById: null,
    createdAt: now,
    updatedAt: now,
  };

  const access = (userId: string, accessLevel: AccessLevel): EventAccess => ({
    id: "44444444-4444-4444-4444-444444444444",
    userId,
    eventId,
    accessLevel,
    createdAt: now,
    updatedAt: now,
  });

  const eventFor = (callerAccessLevel: AccessLevel | null, memberCount = 10) => ({
    ...event,
    eventAccesses: callerAccessLevel ? [access(callerId, callerAccessLevel)] : [],
    _count: { eventAccesses: memberCount },
  });

  const photoFor = (callerAccessLevel: AccessLevel | null, overrides: Partial<Photo> = {}, memberCount = 10) => ({
    id: photoId,
    eventId,
    addedById: uploaderId,
    s3Key: `photos/${uploaderId}/${eventId}/${photoId}`,
    contentType: "image/jpeg",
    sizeBytes: 1024,
    status: "READY" as const,
    createdAt: now,
    updatedAt: now,
    ...overrides,
    event: eventFor(callerAccessLevel, memberCount),
  });

  const buildReport = (overrides: Partial<Report> = {}): Report => ({
    id: reportId,
    eventId,
    eventTitle: event.title,
    pictureKey: "",
    reporterId: callerId,
    targetType: ReportTargetType.PHOTO,
    photoId,
    reportedUserId: uploaderId,
    reason: ReportReason.SPAM,
    note: null,
    status: ReportStatus.OPEN,
    queue: "ORGANIZERS",
    escalationReasons: [],
    escalatedAt: null,
    overdueAlertedAt: null,
    closedReason: null,
    closedByRole: null,
    resolvedById: null,
    resolvedByStaffId: null,
    resolvedAt: null,
    holdUntil: null,
    holdReason: null,
    authorityReference: null,
    authorityReportedAt: null,
    removalDueAt: null,
    removalDueSoonAlertedAt: null,
    removalOverdueAlertedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });

  const memberReport = (overrides: Partial<Report> = {}): Report =>
    buildReport({ targetType: ReportTargetType.MEMBER, photoId: null, ...overrides });

  /**
   * The caller has both a report dismissed within the cooldown and a later
   * OPEN one on the same target (a platform-only reason skips the cooldown):
   * the cooldown lookup finds the first, the open-report lookup the second.
   */
  const dismissedThenOpen = (dismissed: Report, open: Report) =>
    prisma.report.findFirst.mockImplementation(((args: { where: { status?: ReportStatus } }) =>
      Promise.resolve(
        args.where.status === ReportStatus.DISMISSED
          ? dismissed
          : args.where.status === ReportStatus.OPEN
            ? open
            : null,
      )) as never);

  const loggedEvents = (level: "info" | "warn") =>
    logger[level].mock.calls.map(([fields]: [{ event: string }]) => fields.event);

  const organizerA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const organizerB = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

  /** The event's organizers, as the push recipients are looked up. */
  const organizersAre = (...userIds: string[]) =>
    prisma.eventAccess.findMany.mockResolvedValue(userIds.map((userId) => ({ userId })) as never);

  /** The transaction gets a client of its own, so a write outside it can be told apart. Returns that client. */
  const ownTransactionClient = () => {
    const tx = Object.create(prisma) as DeepMockProxy<PrismaClient>;
    prisma.$transaction.mockImplementation(async (fn) => {
      const saved = await (fn as (client: unknown) => Promise<unknown>)(tx);
      // Nothing is sent before the commit.
      expect(notifications.kick).not.toHaveBeenCalled();
      return saved;
    });
    return tx;
  };

  /** What was queued, without the transaction client each call got first. */
  const pushes = () => notifications.notify.mock.calls.map(([, ...push]: unknown[]) => push);

  /** The organizers told about each filed report, and the report, in order. */
  const reportPushes = () =>
    notifications.notifyReportToCheck.mock.calls.map(([, ...push]: unknown[]) => push as [string[], object]);

  beforeEach(async () => {
    prisma = mockDeep<PrismaClient>();
    // Nobody is a moderator, so no report is kept for a verdict of its own.
    prisma.staff.findMany.mockResolvedValue([]);
    photoVisibilityService = { isVisibleTo: jest.fn().mockResolvedValue(true) };
    s3Service = {
      deleteObject: jest.fn().mockResolvedValue(undefined),
      deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
    };
    photoPurgeService = { purgeObjects: jest.fn().mockResolvedValue({ requested: 0, deleted: 0, failed: 0 }) };
    notifications = {
      notify: jest.fn().mockResolvedValue(0),
      notifyReportToCheck: jest.fn().mockResolvedValue(0),
      // Listed with the others by pushes().
      notifyPhotoRemoved: (tx, addedById, photo) =>
        notifications.notify(tx, NotificationType.PHOTO_REMOVED, [addedById], photo) as Promise<number>,
      kick: jest.fn(),
    };
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

    evidenceService = buildEvidenceServiceMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportsService,
        AbilityFactory,
        { provide: PrismaService, useValue: prisma },
        { provide: PhotoVisibilityService, useValue: photoVisibilityService },
        { provide: S3Service, useValue: s3Service },
        { provide: EvidenceService, useValue: evidenceService },
        { provide: PhotoPurgeService, useValue: photoPurgeService },
        { provide: NotificationsService, useValue: notifications },
        { provide: ConfigService, useValue: { getOrThrow: () => DEFAULT_REPORT_DAILY_LIMIT } },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    service = module.get(ReportsService);

    prisma.user.findUnique.mockResolvedValue(callerWithDetails);
    prisma.report.findFirst.mockResolvedValue(null);
    // The caller has no OPEN report that a new one would replace.
    prisma.report.updateManyAndReturn.mockResolvedValue([]);
    prisma.report.count.mockResolvedValue(1);
    prisma.eventAccess.findUnique.mockResolvedValue(access(uploaderId, AccessLevel.PARTICIPANT));
    prisma.eventAccess.findMany.mockResolvedValue([]);
    prisma.reportFormerOrganizer.findMany.mockResolvedValue([]);
    // Interactive transactions run their callback against the same mock client.
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
  });

  describe("reportPhoto", () => {
    const dto = { reason: ReportReason.SPAM, note: "Keeps posting ads" };

    it.each([AccessLevel.ORGANIZER, AccessLevel.PARTICIPANT, AccessLevel.VIEWER])(
      "lets a %s report a photo of the event",
      async (accessLevel) => {
        prisma.photo.findUnique.mockResolvedValue(photoFor(accessLevel) as never);
        prisma.report.createManyAndReturn.mockResolvedValue([buildReport({ note: dto.note })]);

        const result = await service.reportPhoto(photoId, callerId, dto);

        expect(result).toEqual(buildReport({ note: dto.note }));
        expect(prisma.report.createManyAndReturn).toHaveBeenCalledWith({
          data: [
            {
              eventId,
              eventTitle: event.title,
              pictureKey: "",
              targetType: "PHOTO",
              photoId,
              reportedUserId: uploaderId,
              reporterId: callerId,
              reason: "SPAM",
              note: dto.note,
              queue: "ORGANIZERS",
              escalatedAt: null,
              escalationReasons: [],
              removalDueAt: null,
            },
          ],
          skipDuplicates: true,
        });
      },
    );

    it("writes the evidence snapshot in the same transaction as the report", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
      prisma.report.createManyAndReturn.mockResolvedValue([buildReport()]);

      await service.reportPhoto(photoId, callerId, dto);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(evidenceService.writeSnapshot).toHaveBeenCalledWith(prisma, reportId, {
        objectS3Key: `photos/${uploaderId}/${eventId}/${photoId}`,
        contentType: "image/jpeg",
        sizeBytes: 1024,
        subjectUserId: uploaderId,
      });
    });

    it("writes no snapshot for a repeat that returns the caller's open report", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
      prisma.report.createManyAndReturn.mockResolvedValue([]);
      prisma.report.findFirst.mockResolvedValue(buildReport());

      await service.reportPhoto(photoId, callerId, dto);

      expect(evidenceService.writeSnapshot).not.toHaveBeenCalled();
    });

    it("files a child-safety report with the platform, held for a year from the start, and says so", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
      prisma.report.createManyAndReturn.mockResolvedValue([buildReport({ reason: ReportReason.CHILD_SAFETY })]);

      await service.reportPhoto(photoId, callerId, { reason: ReportReason.CHILD_SAFETY });

      expect(prisma.report.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              queue: "PLATFORM",
              escalationReasons: ["SEVERE_REASON", "CHILD_SAFETY"],
              holdReason: "CHILD_SAFETY",
              holdUntil: expect.any(Date) as unknown,
            }),
          ],
        }),
      );
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.escalated", escalationReasons: ["severe_reason", "child_safety"] }),
        expect.any(String),
      );
    });

    it("files an intimate-image report with the platform, with no hold: the image must not be kept", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
      prisma.report.createManyAndReturn.mockResolvedValue([
        buildReport({ reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE }),
      ]);

      await service.reportPhoto(photoId, callerId, { reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE });

      const [data] = (prisma.report.createManyAndReturn.mock.calls[0][0] as { data: Record<string, unknown>[] }).data;
      expect(data).toMatchObject({ queue: "PLATFORM", escalationReasons: ["SEVERE_REASON", "INTIMATE_IMAGE"] });
      expect(data).not.toHaveProperty("holdUntil");
    });

    it("stores a missing note as null and a missing uploader as no reported user", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.VIEWER, { addedById: null }) as never);
      prisma.report.createManyAndReturn.mockResolvedValue([buildReport({ reportedUserId: null })]);

      await service.reportPhoto(photoId, callerId, { reason: ReportReason.OTHER });

      const [args] = prisma.report.createManyAndReturn.mock.calls[0];
      expect(args?.data).toEqual([expect.objectContaining({ note: null, reportedUserId: null })]);
      expect(prisma.eventAccess.findUnique).not.toHaveBeenCalled();
    });

    it("throws NotFoundException when the photo does not exist", async () => {
      prisma.photo.findUnique.mockResolvedValue(null);

      await expect(service.reportPhoto(photoId, callerId, dto)).rejects.toThrow(
        new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Photo", "ID", photoId)),
      );
    });

    it("throws NotFoundException when the event was deleted before it was read with its photo", async () => {
      prisma.photo.findUnique.mockResolvedValue({ ...photoFor(AccessLevel.PARTICIPANT), event: null } as never);

      await expect(service.reportPhoto(photoId, callerId, dto)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("throws NotFoundException for a photo that is not READY, as the read paths do", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.ORGANIZER, { status: "PENDING" }) as never);

      await expect(service.reportPhoto(photoId, callerId, dto)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("throws ForbiddenException when the caller is not a member of the photo's event", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoFor(null) as never);

      await expect(service.reportPhoto(photoId, callerId, dto)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
    });

    it("throws ForbiddenException when the caller has not completed onboarding", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);

      await expect(service.reportPhoto(photoId, callerId, dto)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it("refuses a report of the caller's own photo", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT, { addedById: callerId }) as never);

      await expect(service.reportPhoto(photoId, callerId, dto)).rejects.toMatchObject({
        response: { code: "CANNOT_REPORT_SELF" },
      });
      expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
    });

    it("returns the caller's OPEN report instead of creating a second one", async () => {
      const existing = buildReport({ reason: ReportReason.HARASSMENT });
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
      prisma.report.findFirst.mockResolvedValue(existing);
      // Their own open report hides the photo from them; that must not turn the repeat into a 404.
      photoVisibilityService.isVisibleTo.mockResolvedValue(false);

      await expect(service.reportPhoto(photoId, callerId, dto)).resolves.toEqual(existing);

      expect(prisma.report.findFirst).toHaveBeenCalledWith({
        where: { reporterId: callerId, status: "OPEN", pictureKey: "", eventId, targetType: "PHOTO", photoId },
      });
      expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("returns the winning report when a concurrent submission inserted first", async () => {
      const winner = buildReport();
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
      // The photo was still visible, so no report existed yet; the database then skipped the insert as a duplicate.
      prisma.report.createManyAndReturn.mockResolvedValue([]);
      prisma.report.findFirst.mockResolvedValue(winner);

      await expect(service.reportPhoto(photoId, callerId, dto)).resolves.toEqual(winner);
      expect(prisma.report.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
      // The winner's request logged the creation; this one must not log it again.
      expect(logger.info).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("closes no report without filing the one that replaces it", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
      prisma.report.updateManyAndReturn.mockResolvedValue([buildReport()]);
      prisma.report.createManyAndReturn.mockResolvedValue([]);
      let rolledBack = false;
      prisma.$transaction.mockImplementation((fn) =>
        (fn as (tx: unknown) => Promise<unknown>)(prisma).catch((error: unknown) => {
          rolledBack = true;
          throw error;
        }),
      );

      await expect(service.reportPhoto(photoId, callerId, { reason: ReportReason.CHILD_SAFETY })).rejects.toMatchObject(
        { response: { code: "REPORT_CHANGED_CONCURRENTLY" } },
      );

      expect(rolledBack).toBe(true);
    });

    it("answers 409 when the winning report is resolved on every try", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
      prisma.report.createManyAndReturn.mockResolvedValue([]);

      await expect(service.reportPhoto(photoId, callerId, dto)).rejects.toMatchObject({
        response: { code: "REPORT_CHANGED_CONCURRENTLY" },
      });
      expect(prisma.report.createManyAndReturn).toHaveBeenCalledTimes(3);
    });

    it("files it again when the insert was skipped and the winning report is already resolved", async () => {
      const created = buildReport();
      prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
      prisma.report.createManyAndReturn.mockResolvedValueOnce([]).mockResolvedValueOnce([created]);

      await expect(service.reportPhoto(photoId, callerId, dto)).resolves.toMatchObject({ id: created.id });
    });

    describe("after a dismissal", () => {
      const dismissed = () =>
        buildReport({ status: ReportStatus.DISMISSED, closedReason: "DISMISSED", resolvedAt: new Date() });

      it("refuses the same reporter on the same photo within the cooldown, creating nothing", async () => {
        prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
        prisma.report.findFirst.mockResolvedValueOnce(dismissed());

        await expect(service.reportPhoto(photoId, callerId, dto)).rejects.toMatchObject({
          response: {
            code: "REPORT_RECENTLY_DISMISSED",
            message: resolveApiErrorMessage("REPORT_RECENTLY_DISMISSED", { days: REPORT_DISMISSAL_COOLDOWN_DAYS }),
          },
        });
        expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
      });

      it("looks only for the caller's own dismissed report on this photo, within the cooldown", async () => {
        jest.useFakeTimers({ now: new Date("2026-11-01T12:00:00.000Z"), doNotFake: ["nextTick", "setImmediate"] });
        try {
          prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
          prisma.report.createManyAndReturn.mockResolvedValue([buildReport()]);

          await service.reportPhoto(photoId, callerId, dto);

          expect(prisma.report.findFirst).toHaveBeenCalledWith({
            where: {
              reporterId: callerId,
              eventId,
              targetType: "PHOTO",
              photoId,
              status: "DISMISSED",
              resolvedAt: { gte: new Date("2026-10-25T12:00:00.000Z") },
            },
            select: { id: true, status: true },
          });
        } finally {
          jest.useRealTimers();
        }
      });

      it.each([ReportReason.CHILD_SAFETY, ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE])(
        "never refuses a %s report, which the platform judges anyway",
        async (reason) => {
          prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
          prisma.report.findFirst.mockResolvedValue(dismissed());
          prisma.report.createManyAndReturn.mockResolvedValue([buildReport({ reason, queue: "PLATFORM" })]);

          await expect(service.reportPhoto(photoId, callerId, { reason })).resolves.toBeDefined();
          expect(prisma.report.createManyAndReturn).toHaveBeenCalled();
        },
      );
    });

    describe("the daily limit", () => {
      /** Reports the caller has filed in the event today, the new one included. */
      const filedToday = (count: number) => prisma.report.count.mockResolvedValue(count);

      beforeEach(() => {
        prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
        prisma.report.createManyAndReturn.mockResolvedValue([buildReport()]);
      });

      it("takes the report that reaches it and refuses the next with 429", async () => {
        filedToday(DEFAULT_REPORT_DAILY_LIMIT);
        await expect(service.reportPhoto(photoId, callerId, dto)).resolves.toBeDefined();

        filedToday(DEFAULT_REPORT_DAILY_LIMIT + 1);
        logger.info.mockClear();
        await expect(service.reportPhoto(photoId, callerId, dto)).rejects.toMatchObject({
          status: 429,
          response: {
            code: "REPORT_DAILY_LIMIT_REACHED",
            message: resolveApiErrorMessage("REPORT_DAILY_LIMIT_REACHED", { limit: DEFAULT_REPORT_DAILY_LIMIT }),
          },
        });
        expect(logger.info).not.toHaveBeenCalled();
        expect(notifications.kick).not.toHaveBeenCalled();
      });

      it("counts the caller's reports in this event in the last 24 hours, without the platform-only reasons", async () => {
        jest.useFakeTimers({ now: new Date("2026-11-01T12:00:00.000Z"), doNotFake: ["nextTick", "setImmediate"] });
        try {
          await service.reportPhoto(photoId, callerId, dto);

          expect(prisma.report.count).toHaveBeenCalledWith({
            where: {
              reporterId: callerId,
              eventId,
              createdAt: { gt: new Date("2026-10-31T12:00:00.000Z") },
              reason: { notIn: [ReportReason.CHILD_SAFETY, ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE] },
            },
          });
        } finally {
          jest.useRealTimers();
        }
      });

      it("gives a repeat the OPEN report back, however many the caller filed", async () => {
        const open = buildReport();
        filedToday(DEFAULT_REPORT_DAILY_LIMIT + 1);
        prisma.report.createManyAndReturn.mockResolvedValue([]);
        prisma.report.findFirst.mockResolvedValue(open);

        await expect(service.reportPhoto(photoId, callerId, dto)).resolves.toEqual(open);
      });

      it.each([ReportReason.CHILD_SAFETY, ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE])(
        "never refuses a %s report",
        async (reason) => {
          filedToday(DEFAULT_REPORT_DAILY_LIMIT + 1);
          prisma.report.createManyAndReturn.mockResolvedValue([buildReport({ reason, queue: "PLATFORM" })]);

          await expect(service.reportPhoto(photoId, callerId, { reason })).resolves.toBeDefined();
        },
      );
    });

    it("treats a photo the caller cannot see (blocked, or already hidden) as not found", async () => {
      const photo = photoFor(AccessLevel.PARTICIPANT);
      prisma.photo.findUnique.mockResolvedValue(photo as never);
      photoVisibilityService.isVisibleTo.mockResolvedValue(false);

      await expect(service.reportPhoto(photoId, callerId, dto)).rejects.toThrow(
        new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Photo", "ID", photoId)),
      );
      expect(photoVisibilityService.isVisibleTo).toHaveBeenCalledWith(photoId, callerId, photo.event);
      expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
    });

    describe("audit and escalation", () => {
      beforeEach(() => {
        prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
      });

      it("logs report.created with ids, reason and target type, and never the note", async () => {
        prisma.report.createManyAndReturn.mockResolvedValue([buildReport({ note: dto.note })]);

        await service.reportPhoto(photoId, callerId, dto);

        expect(logger.info).toHaveBeenCalledWith(
          {
            event: "report.created",
            reportId,
            eventId,
            callerId,
            targetType: "PHOTO",
            photoId,
            reportedUserId: uploaderId,
            reason: "SPAM",
            queue: "ORGANIZERS",
            audit: true,
          },
          "Report created",
        );
        expect(JSON.stringify(logger.info.mock.calls)).not.toContain(dto.note);
      });

      it("does not escalate an ordinary report", async () => {
        prisma.report.createManyAndReturn.mockResolvedValue([buildReport()]);

        await service.reportPhoto(photoId, callerId, dto);

        expect(logger.warn).not.toHaveBeenCalled();
      });

      it.each([ReportReason.NUDITY_OR_SEXUAL, ReportReason.VIOLENCE])(
        "escalates a %s report as a distinct event",
        async (reason) => {
          prisma.report.createManyAndReturn.mockResolvedValue([buildReport({ reason })]);

          await service.reportPhoto(photoId, callerId, { reason });

          expect(loggedEvents("info")).toEqual(["report.created"]);
          // The alert line names the report, never a person: the identities
          // stay on report.created.
          expect(logger.warn).toHaveBeenCalledWith(
            {
              event: "report.escalated",
              reportId,
              eventId,
              reason,
              queue: "ORGANIZERS",
              escalationReasons: ["severe_reason"],
              severity: "ticket",
              nobodyFree: null,
            },
            expect.any(String),
          );
        },
      );

      it("escalates a report of an organizer's photo", async () => {
        prisma.eventAccess.findUnique.mockResolvedValue(access(uploaderId, AccessLevel.ORGANIZER));
        prisma.eventAccess.count.mockResolvedValue(1);
        prisma.report.createManyAndReturn.mockResolvedValue([buildReport()]);

        await service.reportPhoto(photoId, callerId, dto);

        expect(prisma.eventAccess.findUnique).toHaveBeenCalledWith({
          where: { userId_eventId: { userId: uploaderId, eventId } },
        });
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ escalationReasons: ["target_is_organizer"] }),
          expect.any(String),
        );
      });

      it("also flags a report about an organizer when no other one can act, so nobody in the event can judge it", async () => {
        prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
        prisma.eventAccess.findUnique.mockResolvedValue(access(uploaderId, AccessLevel.ORGANIZER));
        prisma.eventAccess.count.mockResolvedValue(0);
        prisma.report.createManyAndReturn.mockResolvedValue([buildReport()]);

        await service.reportPhoto(photoId, callerId, { reason: ReportReason.SPAM });

        // A suspended organizer, or one whose account is being deleted, can't judge it either.
        expect(prisma.eventAccess.count).toHaveBeenCalledWith({
          where: {
            eventId,
            accessLevel: "ORGANIZER",
            user: { suspendedAt: null, deletionStartedAt: null },
            userId: { not: uploaderId },
          },
        });
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ escalationReasons: ["target_is_organizer", "target_is_sole_organizer"] }),
          expect.any(String),
        );
      });

      it("escalates the report that takes the photo to the hide threshold, and only that one", async () => {
        prisma.report.createManyAndReturn.mockResolvedValue([buildReport()]);

        prisma.report.count.mockResolvedValue(2);
        await service.reportPhoto(photoId, callerId, dto);
        expect(logger.warn).not.toHaveBeenCalled();

        prisma.report.count.mockResolvedValue(3);
        await service.reportPhoto(photoId, callerId, dto);
        expect(prisma.report.count).toHaveBeenLastCalledWith({ where: { photoId, status: "OPEN" } });
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ escalationReasons: ["hide_threshold_reached"] }),
          expect.any(String),
        );

        logger.warn.mockClear();
        prisma.report.count.mockResolvedValue(4);
        // The third report is still OPEN and recorded the hide.
        prisma.report.findFirst.mockResolvedValue({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" } as never);
        await service.reportPhoto(photoId, callerId, dto);
        expect(logger.warn).not.toHaveBeenCalled();
      });

      it("uses the small-event threshold of 2 where 3 reports could never be collected", async () => {
        prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT, {}, 3) as never);
        prisma.report.createManyAndReturn.mockResolvedValue([buildReport()]);
        prisma.report.count.mockResolvedValue(2);

        await service.reportPhoto(photoId, callerId, dto);

        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ escalationReasons: ["hide_threshold_reached"] }),
          expect.any(String),
        );
      });

      it("names every reason when several apply", async () => {
        prisma.eventAccess.findUnique.mockResolvedValue(access(uploaderId, AccessLevel.ORGANIZER));
        prisma.report.createManyAndReturn.mockResolvedValue([buildReport({ reason: ReportReason.VIOLENCE })]);
        prisma.report.count.mockResolvedValue(3);

        await service.reportPhoto(photoId, callerId, { reason: ReportReason.VIOLENCE });

        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({
            escalationReasons: ["severe_reason", "target_is_organizer", "hide_threshold_reached"],
          }),
          expect.any(String),
        );
      });
    });

    describe("pushes", () => {
      beforeEach(() => {
        prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.PARTICIPANT) as never);
        prisma.report.createManyAndReturn.mockResolvedValue([buildReport()]);
      });

      it("tells the event's organizers, leaving out the reporter and the uploader", async () => {
        // Both are organizers here (the uploader as if promoted since the report was routed); neither is told.
        organizersAre(organizerA, callerId, organizerB, uploaderId);

        await service.reportPhoto(photoId, callerId, dto);

        expect(prisma.eventAccess.findMany).toHaveBeenCalledWith({
          where: { eventId, accessLevel: "ORGANIZER" },
          select: { userId: true },
        });
        expect(reportPushes()).toEqual([
          [[organizerA, organizerB], { id: reportId, eventId, createdAt: buildReport().createdAt }],
        ]);
      });

      it("tells no organizer about a report filed straight into the platform queue", async () => {
        organizersAre(organizerA, uploaderId);
        // A report of an organizer's photo starts with the platform.
        prisma.eventAccess.findUnique.mockResolvedValue(access(uploaderId, AccessLevel.ORGANIZER));
        prisma.eventAccess.count.mockResolvedValue(2);
        prisma.report.createManyAndReturn.mockResolvedValue([
          buildReport({ queue: "PLATFORM", escalationReasons: ["TARGET_IS_ORGANIZER"] }),
        ]);

        await service.reportPhoto(photoId, callerId, dto);

        expect(prisma.report.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({ data: [expect.objectContaining({ queue: "PLATFORM" })] }),
        );
        expect(notifications.notifyReportToCheck).not.toHaveBeenCalled();
      });

      it("tells no organizer about a platform-only reason, also when it takes the photo to the hide threshold", async () => {
        organizersAre(organizerA);
        prisma.report.createManyAndReturn.mockResolvedValue([
          buildReport({ reason: ReportReason.CHILD_SAFETY, queue: "PLATFORM" }),
        ]);
        prisma.report.count.mockResolvedValue(3);

        await service.reportPhoto(photoId, callerId, { reason: ReportReason.CHILD_SAFETY });

        expect(notifications.notifyReportToCheck).not.toHaveBeenCalled();
        expect(notifications.notify).not.toHaveBeenCalled();
      });

      it("tells the organizers once about a report that also hides the photo", async () => {
        organizersAre(organizerA);
        prisma.report.count.mockResolvedValue(3);

        await service.reportPhoto(photoId, callerId, dto);

        expect(notifications.notifyReportToCheck).toHaveBeenCalledTimes(1);
        expect(notifications.notify).not.toHaveBeenCalled();
      });

      it("queues nothing when the event's only organizer is the reporter", async () => {
        prisma.photo.findUnique.mockResolvedValue(photoFor(AccessLevel.ORGANIZER) as never);
        organizersAre(callerId);
        // The report also takes the photo to the hide threshold.
        prisma.report.count.mockResolvedValue(3);

        await service.reportPhoto(photoId, callerId, dto);

        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ escalationReasons: ["hide_threshold_reached"] }),
          expect.any(String),
        );
        expect(reportPushes().flatMap(([organizerIds]) => organizerIds)).toEqual([]);
      });

      it("queues nothing for a repeat that returns the caller's open report", async () => {
        organizersAre(organizerA);
        prisma.report.findFirst.mockResolvedValue(buildReport());

        // Their own open report hides the photo from them...
        photoVisibilityService.isVisibleTo.mockResolvedValueOnce(false);
        await expect(service.reportPhoto(photoId, callerId, dto)).resolves.toEqual(buildReport());
        // ...and a submission that raced it is skipped by the insert.
        prisma.report.createManyAndReturn.mockResolvedValue([]);
        await expect(service.reportPhoto(photoId, callerId, dto)).resolves.toEqual(buildReport());

        expect(notifications.notifyReportToCheck).not.toHaveBeenCalled();
      });

      it("sends the queued pushes only once the report is committed", async () => {
        organizersAre(organizerA);
        notifications.notifyReportToCheck.mockResolvedValue(1);
        prisma.report.count.mockResolvedValue(3);
        const tx = ownTransactionClient();

        await service.reportPhoto(photoId, callerId, dto);

        expect((notifications.notifyReportToCheck.mock.calls as [unknown][]).map(([client]) => client)).toEqual([tx]);
        expect(notifications.kick).toHaveBeenCalledTimes(1);
      });

      // Each of these runs in the report's transaction: it takes the report back with it, and a retry does it all.
      it.each([
        ["counting the report", () => prisma.report.count.mockRejectedValueOnce(new Error("connection reset"))],
        ["recording what it hid", () => prisma.report.update.mockRejectedValueOnce(new Error("connection reset"))],
        [
          "queuing the push",
          () => notifications.notifyReportToCheck.mockRejectedValueOnce(new Error("connection reset")),
        ],
      ])("fails the request, announcing nothing, when %s fails", async (_, breakIt) => {
        organizersAre(organizerA);
        prisma.report.count.mockResolvedValue(3);
        breakIt();

        await expect(service.reportPhoto(photoId, callerId, dto)).rejects.toThrow("connection reset");

        expect(notifications.kick).not.toHaveBeenCalled();
        expect(logger.info).not.toHaveBeenCalled();
        expect(logger.warn).not.toHaveBeenCalled();
      });

      it("takes the target's lock before the insert, so reports on one photo count one after the other", async () => {
        await service.reportPhoto(photoId, callerId, dto);

        // The event's turn and then the caller's own for the daily limit come first, always in this order.
        expect(prisma.$executeRaw.mock.calls[0]).toContainEqual([`event-reports:${eventId}`]);
        expect(prisma.$executeRaw.mock.calls[1]).toContain(`report-limit:${eventId}:${callerId}`);
        expect(prisma.$executeRaw.mock.calls[2]).toContain(`report-target:PHOTO:${eventId}:${photoId}`);
        expect(prisma.$executeRaw.mock.invocationCallOrder[2]).toBeLessThan(
          prisma.report.createManyAndReturn.mock.invocationCallOrder[0],
        );
      });
    });
  });

  describe("reportEvent", () => {
    const dto = { reason: ReportReason.SPAM, note: "The cover is an ad" };
    const eventReport = (overrides: Partial<Report> = {}) =>
      buildReport({ targetType: ReportTargetType.EVENT, photoId: null, reportedUserId: null, ...overrides });
    const eventWithCallerAccess = (accessLevel: AccessLevel | null, memberCount = 10) => ({
      ...event,
      eventAccesses: accessLevel ? [access(callerId, accessLevel)] : [],
      _count: { eventAccesses: memberCount },
    });
    const escalationReasonsLogged = () => {
      const calls = logger.warn.mock.calls as [{ escalationReasons?: string[] }?][];
      return calls.at(-1)?.[0]?.escalationReasons;
    };

    /** OPEN event reports as the under-review check selects them. */
    const openEventReports = (count: number, reason: ReportReason = ReportReason.SPAM) =>
      Array.from({ length: count }, (_, i) => ({ id: `report-${i}`, reason, reporterId: `reporter-${i}` })) as never;

    beforeEach(() => {
      prisma.report.findMany.mockResolvedValue([]);
      prisma.event.updateMany.mockResolvedValue({ count: 0 });
    });

    it("takes turns with the event's organizers leaving it, before any other lock", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.VIEWER) as never);
      prisma.report.createManyAndReturn.mockResolvedValue([eventReport()] as never);

      await service.reportEvent(eventId, callerId, dto);

      expect(prisma.$executeRaw.mock.calls[0]).toContainEqual([
        `event-organizers:${eventId}`,
        `event-reports:${eventId}`,
      ]);
      expect(prisma.$executeRaw.mock.calls[1]).toContain(`report-limit:${eventId}:${callerId}`);
    });

    it("lets any member report the event itself, naming no photo and no member", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.VIEWER));
      prisma.report.createManyAndReturn.mockResolvedValue([eventReport({ reason: dto.reason, note: dto.note })]);

      const result = await service.reportEvent(eventId, callerId, dto);

      expect(result.targetType).toBe("EVENT");
      expect(prisma.report.createManyAndReturn).toHaveBeenCalledWith({
        data: [
          {
            eventId,
            eventTitle: event.title,
            pictureKey: "",
            targetType: "EVENT",
            photoId: null,
            reportedUserId: null,
            reporterId: callerId,
            reason: "SPAM",
            note: "The cover is an ad",
            // About the organizers' own content: the platform's from the start.
            queue: "PLATFORM",
            escalatedAt: expect.any(Date) as unknown,
            escalationReasons: ["TARGET_IS_EVENT"],
            removalDueAt: null,
          },
        ],
        skipDuplicates: true,
      });
    });

    it("always escalates it to the platform owner, whatever the reason", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      prisma.report.createManyAndReturn.mockResolvedValue([eventReport()]);

      await service.reportEvent(eventId, callerId, dto);

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "report.escalated",
          reportId,
          escalationReasons: ["target_is_event"],
        }),
        expect.any(String),
      );
    });

    it("names who set the event's cover in the report's log lines", async () => {
      const coverSetter = "33333333-3333-3333-3333-333333333333";
      prisma.event.findUnique.mockResolvedValue({
        ...eventWithCallerAccess(AccessLevel.PARTICIPANT),
        coverUpdatedById: coverSetter,
      });
      prisma.report.createManyAndReturn.mockResolvedValue([eventReport()]);

      await service.reportEvent(eventId, callerId, dto);

      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.created", coverUpdatedById: coverSetter }),
        "Report created",
      );
    });

    describe("under review", () => {
      it("puts the event under review when its OPEN event reports reach the hide threshold", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
        prisma.report.createManyAndReturn.mockResolvedValue([eventReport()]);
        prisma.report.findMany.mockResolvedValue(openEventReports(REPORT_HIDE_THRESHOLD));
        prisma.event.updateMany.mockResolvedValue({ count: 1 });

        await service.reportEvent(eventId, callerId, dto);

        expect(prisma.report.findMany).toHaveBeenCalledWith({
          where: { eventId, targetType: ReportTargetType.EVENT, status: ReportStatus.OPEN },
          select: { id: true, reason: true, reporterId: true },
        });
        expect(prisma.event.updateMany).toHaveBeenCalledWith({
          where: { id: eventId, underReviewAt: null },
          data: { underReviewAt: expect.any(Date) as Date },
        });
        expect(escalationReasonsLogged()).toEqual(["target_is_event", "event_under_review"]);
      });

      it("goes under review at a single child-safety report, whatever the event's size", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT, 300));
        prisma.report.createManyAndReturn.mockResolvedValue([eventReport({ reason: ReportReason.CHILD_SAFETY })]);
        prisma.report.findMany.mockResolvedValue([{ reason: ReportReason.CHILD_SAFETY }] as never);
        prisma.event.updateMany.mockResolvedValue({ count: 1 });

        await service.reportEvent(eventId, callerId, { reason: ReportReason.CHILD_SAFETY });

        expect(prisma.event.updateMany).toHaveBeenCalled();
        expect(escalationReasonsLogged()).toContain("event_under_review");
      });

      it("needs only two reports in an event of three or fewer", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT, 3));
        prisma.report.createManyAndReturn.mockResolvedValue([eventReport()]);
        prisma.report.findMany.mockResolvedValue(openEventReports(SMALL_EVENT_REPORT_HIDE_THRESHOLD));
        prisma.event.updateMany.mockResolvedValue({ count: 1 });

        await service.reportEvent(eventId, callerId, dto);

        expect(escalationReasonsLogged()).toContain("event_under_review");
      });

      it("leaves the event alone below the threshold", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
        prisma.report.createManyAndReturn.mockResolvedValue([eventReport()]);
        prisma.report.findMany.mockResolvedValue(openEventReports(REPORT_HIDE_THRESHOLD - 1));

        await service.reportEvent(eventId, callerId, dto);

        expect(prisma.event.updateMany).not.toHaveBeenCalled();
        expect(escalationReasonsLogged()).toEqual(["target_is_event"]);
      });

      it("does not say so again for an event already under review", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
        prisma.report.createManyAndReturn.mockResolvedValue([eventReport()]);
        prisma.report.findMany.mockResolvedValue(openEventReports(REPORT_HIDE_THRESHOLD + 1));
        prisma.event.updateMany.mockResolvedValue({ count: 0 });

        await service.reportEvent(eventId, callerId, dto);

        expect(escalationReasonsLogged()).toEqual(["target_is_event"]);
      });

      it("needs a tenth of a large event's members when no report is severe", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT, 100));
        prisma.report.createManyAndReturn.mockResolvedValue([eventReport()]);
        prisma.report.findMany.mockResolvedValue(openEventReports(9));

        await service.reportEvent(eventId, callerId, dto);

        expect(prisma.event.updateMany).not.toHaveBeenCalled();

        prisma.report.findMany.mockResolvedValue(openEventReports(10));
        prisma.event.updateMany.mockResolvedValue({ count: 1 });

        await service.reportEvent(eventId, callerId, dto);

        expect(escalationReasonsLogged()).toContain("event_under_review");
      });

      it("keeps the hide threshold in a large event once any open report is severe", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT, 100));
        prisma.report.createManyAndReturn.mockResolvedValue([eventReport()]);
        prisma.report.findMany.mockResolvedValue([
          ...openEventReports(REPORT_HIDE_THRESHOLD - 1),
          { reason: ReportReason.VIOLENCE },
        ] as never);
        prisma.event.updateMany.mockResolvedValue({ count: 1 });

        await service.reportEvent(eventId, callerId, dto);

        expect(escalationReasonsLogged()).toContain("event_under_review");
      });

      it("checks nothing for a repeat of the caller's OPEN report", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
        prisma.report.createManyAndReturn.mockResolvedValue([]);
        prisma.report.findFirst.mockResolvedValue(eventReport());

        await service.reportEvent(eventId, callerId, dto);

        expect(prisma.event.updateMany).not.toHaveBeenCalled();
      });
    });

    it("adds severe_reason for nudity or violence", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      prisma.report.createManyAndReturn.mockResolvedValue([eventReport({ reason: ReportReason.VIOLENCE })]);

      await service.reportEvent(eventId, callerId, { reason: ReportReason.VIOLENCE });

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ escalationReasons: ["severe_reason", "target_is_event"] }),
        expect.any(String),
      );
    });

    it("returns the caller's OPEN report on the event instead of creating a second one", async () => {
      const existing = eventReport();
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      prisma.report.createManyAndReturn.mockResolvedValue([]);
      prisma.report.findFirst.mockResolvedValue(existing);

      await expect(service.reportEvent(eventId, callerId, dto)).resolves.toEqual(existing);
      expect(prisma.report.findFirst).toHaveBeenCalledWith({
        where: {
          reporterId: callerId,
          status: "OPEN",
          pictureKey: "",
          eventId,
          targetType: "EVENT",
          reportedUserId: null,
        },
      });
    });

    it("refuses a repeat event report within the cooldown with 409, matching the caller's dismissed event report by event with no reported user", async () => {
      jest.useFakeTimers({ now: new Date("2026-11-01T12:00:00.000Z"), doNotFake: ["nextTick", "setImmediate"] });
      try {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
        prisma.report.findFirst.mockResolvedValueOnce(
          eventReport({ status: ReportStatus.DISMISSED, closedReason: "DISMISSED", resolvedAt: new Date() }),
        );

        await expect(service.reportEvent(eventId, callerId, dto)).rejects.toMatchObject({
          response: {
            code: "REPORT_RECENTLY_DISMISSED",
            message: resolveApiErrorMessage("REPORT_RECENTLY_DISMISSED", { days: REPORT_DISMISSAL_COOLDOWN_DAYS }),
          },
        });
        expect(prisma.report.findFirst).toHaveBeenCalledWith({
          where: {
            reporterId: callerId,
            eventId,
            targetType: "EVENT",
            reportedUserId: null,
            status: "DISMISSED",
            resolvedAt: { gte: new Date("2026-10-25T12:00:00.000Z") },
          },
          select: { id: true, status: true },
        });
        expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it("returns the caller's OPEN event report, not 409, when their older event report was dismissed within the cooldown", async () => {
      const open = eventReport({ reason: ReportReason.CHILD_SAFETY });
      dismissedThenOpen(
        eventReport({
          id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
          status: ReportStatus.DISMISSED,
          closedReason: "DISMISSED",
          resolvedAt: new Date(),
        }),
        open,
      );
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      // The OPEN report holds the partial unique index, so an insert would be skipped.
      prisma.report.createManyAndReturn.mockResolvedValue([]);

      await expect(service.reportEvent(eventId, callerId, dto)).resolves.toEqual(open);
    });

    it("snapshots the event's cover key and who set it, and no object for an event without a cover", async () => {
      const coverSetter = "33333333-3333-3333-3333-333333333333";
      const coverS3Key = `event-covers/${eventId}/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa`;
      prisma.report.createManyAndReturn.mockResolvedValue([eventReport()]);

      prisma.event.findUnique.mockResolvedValue({
        ...eventWithCallerAccess(AccessLevel.PARTICIPANT),
        coverS3Key,
        coverUpdatedById: coverSetter,
      });
      await service.reportEvent(eventId, callerId, dto);

      expect(evidenceService.writeSnapshot).toHaveBeenLastCalledWith(prisma, reportId, {
        objectS3Key: coverS3Key,
        subjectUserId: coverSetter,
      });

      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      await service.reportEvent(eventId, callerId, dto);

      expect(evidenceService.writeSnapshot).toHaveBeenLastCalledWith(prisma, reportId, {
        objectS3Key: null,
        subjectUserId: null,
      });
      expect(evidenceService.writeSnapshot).toHaveBeenCalledTimes(2);
    });

    it("throws NotFoundException when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      await expect(service.reportEvent(eventId, callerId, dto)).rejects.toThrow(
        new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId)),
      );
    });

    it("throws ForbiddenException when the caller is not a member of the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(null));

      await expect(service.reportEvent(eventId, callerId, dto)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
    });
  });

  describe("reportMember", () => {
    const dto = { reason: ReportReason.HARASSMENT };
    const targetUserId = uploaderId;
    const avatarS3Key = `avatars/${targetUserId}/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa`;

    const targetIs = (accessLevel: AccessLevel, picture: string | null = null) => {
      prisma.eventAccess.findUnique.mockResolvedValue({
        ...access(targetUserId, accessLevel),
        user: { details: { avatarS3Key: picture } },
      } as never);
      prisma.userDetails.findUnique.mockResolvedValue({ avatarS3Key: picture } as never);
    };

    beforeEach(() => {
      targetIs(AccessLevel.PARTICIPANT);
      // The membership, locked while the report is saved.
      prisma.$queryRaw.mockResolvedValue([{}]);
    });

    const eventWithCallerAccess = (accessLevel: AccessLevel | null) => ({
      ...event,
      eventAccesses: accessLevel ? [access(callerId, accessLevel)] : [],
    });

    it("lets a member report another member of the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.VIEWER));
      prisma.report.createManyAndReturn.mockResolvedValue([memberReport({ reason: dto.reason })]);

      const result = await service.reportMember(eventId, targetUserId, callerId, dto);

      expect(result.targetType).toBe("MEMBER");
      expect(prisma.eventAccess.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId_eventId: { userId: targetUserId, eventId }, user: { deletionStartedAt: null } },
        }),
      );
      expect(prisma.report.createManyAndReturn).toHaveBeenCalledWith({
        data: [
          {
            eventId,
            eventTitle: event.title,
            pictureKey: "",
            targetType: "MEMBER",
            photoId: null,
            reportedUserId: targetUserId,
            reporterId: callerId,
            reason: "HARASSMENT",
            note: null,
            queue: "ORGANIZERS",
            escalatedAt: null,
            escalationReasons: [],
            removalDueAt: null,
          },
        ],
        skipDuplicates: true,
      });
      // No photo involved, so no threshold to count towards: only the daily limit counts.
      expect(prisma.report.count).toHaveBeenCalledTimes(1);
    });

    it("tells the event's organizers about an organizer-queue member report", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      prisma.report.createManyAndReturn.mockResolvedValue([memberReport({ reason: dto.reason })]);
      organizersAre(organizerA);

      await service.reportMember(eventId, targetUserId, callerId, dto);

      expect(reportPushes()).toEqual([
        [[organizerA], expect.objectContaining({ id: memberReport().id, eventId }) as object],
      ]);
    });

    it("throws NotFoundException when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      await expect(service.reportMember(eventId, targetUserId, callerId, dto)).rejects.toThrow(
        new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId)),
      );
    });

    it("throws ForbiddenException when the caller is not a member of the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(null));

      await expect(service.reportMember(eventId, targetUserId, callerId, dto)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.eventAccess.findUnique).not.toHaveBeenCalled();
    });

    it("refuses a report of yourself", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));

      await expect(service.reportMember(eventId, callerId, callerId, dto)).rejects.toMatchObject({
        response: { code: "CANNOT_REPORT_SELF" },
      });
    });

    it("refuses a target who is not a member of the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      prisma.eventAccess.findUnique.mockResolvedValue(null);

      await expect(service.reportMember(eventId, targetUserId, callerId, dto)).rejects.toMatchObject({
        response: { code: "TARGET_NOT_A_MEMBER" },
      });
      expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
    });

    it("returns the caller's OPEN report on that member instead of creating a second one", async () => {
      const existing = memberReport();
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      // The partial unique index is the duplicate check: the insert is skipped, sequentially or in a race.
      prisma.report.createManyAndReturn.mockResolvedValue([]);
      prisma.report.findFirst.mockResolvedValue(existing);

      await expect(service.reportMember(eventId, targetUserId, callerId, dto)).resolves.toEqual(existing);

      expect(prisma.report.findFirst).toHaveBeenCalledWith({
        where: {
          reporterId: callerId,
          status: "OPEN",
          pictureKey: "",
          eventId,
          targetType: "MEMBER",
          reportedUserId: targetUserId,
        },
      });
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("returns the caller's OPEN report on the member, not 409, when their older report on them was dismissed within the cooldown", async () => {
      const open = memberReport({ reason: ReportReason.CHILD_SAFETY, queue: "PLATFORM" });
      dismissedThenOpen(
        memberReport({
          id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
          status: ReportStatus.DISMISSED,
          closedReason: "DISMISSED",
          resolvedAt: new Date(),
        }),
        open,
      );
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      // The OPEN report holds the partial unique index, so an insert would be skipped.
      prisma.report.createManyAndReturn.mockResolvedValue([]);

      await expect(service.reportMember(eventId, targetUserId, callerId, dto)).resolves.toEqual(open);
    });

    it("escalates a report of an organizer", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      targetIs(AccessLevel.ORGANIZER);
      prisma.report.createManyAndReturn.mockResolvedValue([memberReport()]);

      await service.reportMember(eventId, targetUserId, callerId, dto);

      expect(loggedEvents("info")).toEqual(["report.created"]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "report.escalated",
          reportId,
          escalationReasons: ["target_is_organizer"],
        }),
        expect.any(String),
      );
    });

    it("refuses the intimate-image reason with 400 on a member without a profile picture", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));

      await expect(
        service.reportMember(eventId, targetUserId, callerId, { reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.report.createManyAndReturn).not.toHaveBeenCalled();
    });

    it.each([avatarS3Key, null])("keeps the profile picture they have as evidence: %s", async (picture) => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      targetIs(AccessLevel.PARTICIPANT, picture);
      prisma.report.createManyAndReturn.mockResolvedValue([memberReport()]);

      await service.reportMember(eventId, targetUserId, callerId, dto);

      expect(evidenceService.writeSnapshot).toHaveBeenCalledWith(prisma, reportId, {
        objectS3Key: picture,
        subjectUserId: targetUserId,
      });
    });

    it.each([
      [ReportReason.NUDITY_OR_SEXUAL, avatarS3Key, "PLATFORM", ["SEVERE_REASON"]],
      [ReportReason.NUDITY_OR_SEXUAL, null, "ORGANIZERS", ["SEVERE_REASON"]],
      [ReportReason.VIOLENCE, avatarS3Key, "ORGANIZERS", ["SEVERE_REASON"]],
      [ReportReason.HARASSMENT, avatarS3Key, "ORGANIZERS", []],
      [ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE, avatarS3Key, "PLATFORM", ["SEVERE_REASON", "INTIMATE_IMAGE"]],
    ])("files %s about a member with the picture %s with %s", async (reason, picture, queue, escalationReasons) => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      targetIs(AccessLevel.PARTICIPANT, picture);
      prisma.report.createManyAndReturn.mockResolvedValue([memberReport({ reason })]);

      await service.reportMember(eventId, targetUserId, callerId, { reason });

      expect(prisma.report.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              queue,
              escalatedAt: queue === "PLATFORM" ? (expect.any(Date) as unknown) : null,
              escalationReasons,
              removalDueAt:
                reason === ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE ? (expect.any(Date) as unknown) : null,
            }),
          ],
        }),
      );
    });

    it("files a report about an organizer straight into the platform's queue", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      targetIs(AccessLevel.ORGANIZER);
      prisma.eventAccess.count.mockResolvedValue(2);
      prisma.report.createManyAndReturn.mockResolvedValue([memberReport()]);

      await service.reportMember(eventId, targetUserId, callerId, dto);

      expect(prisma.report.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              queue: "PLATFORM",
              escalatedAt: expect.any(Date) as unknown,
              escalationReasons: ["TARGET_IS_ORGANIZER"],
            }),
          ],
        }),
      );
    });

    it("files a report in a closed gallery into the platform's queue: organizers can't see it any more", async () => {
      const closed = { ...event, galleryClosesAt: new Date(Date.now() - 60_000) };
      prisma.event.findUnique.mockResolvedValue({
        ...closed,
        eventAccesses: [access(callerId, AccessLevel.PARTICIPANT)],
      } as never);
      prisma.report.createManyAndReturn.mockResolvedValue([memberReport()]);

      await service.reportMember(eventId, targetUserId, callerId, dto);

      expect(prisma.report.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [expect.objectContaining({ queue: "PLATFORM", escalationReasons: ["GALLERY_CLOSED"] })],
        }),
      );
    });

    it("does not escalate a HARASSMENT report of an ordinary member", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.PARTICIPANT));
      prisma.report.createManyAndReturn.mockResolvedValue([memberReport()]);

      await service.reportMember(eventId, targetUserId, callerId, dto);

      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe("listReports", () => {
    const eventWithCallerAccess = (accessLevel: AccessLevel | null) => ({
      ...event,
      eventAccesses: accessLevel ? [access(callerId, accessLevel)] : [],
    });

    it("returns the event's reports to an organizer, newest first, with the default page size", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.ORGANIZER));
      prisma.report.findMany.mockResolvedValue([buildReport()]);

      const page = await service.listReports(eventId, callerId, {});

      expect(page).toEqual({ items: [buildReport()], nextCursor: null });
      expect(prisma.report.findMany).toHaveBeenCalledWith({
        where: { AND: [{ eventId }, expect.anything()] },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 51,
      });
    });

    it("filters by status and continues from a cursor with a keyset WHERE", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.ORGANIZER));
      prisma.report.findMany.mockResolvedValue([]);
      const last = { createdAt: new Date("2026-06-10T12:00:00.500Z"), id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee" };

      await service.listReports(eventId, callerId, { status: "OPEN", cursor: encodeKeysetCursor(last), limit: 10 });

      expect(prisma.report.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { eventId, OR: [{ status: "OPEN", AND: NOT_REPLACED }, { id: { in: [] } }] },
              expect.anything(),
              { OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] },
            ],
          },
          take: 11,
        }),
      );
    });

    it("returns a nextCursor when more reports exist", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(AccessLevel.ORGANIZER));
      const reports = [1, 2, 3].map((n) =>
        buildReport({ id: `dddddddd-dddd-dddd-dddd-00000000000${n}`, createdAt: new Date(now.getTime() - n) }),
      );
      prisma.report.findMany.mockResolvedValue(reports);

      const page = await service.listReports(eventId, callerId, { limit: 2 });

      expect(page.items).toEqual(reports.slice(0, 2));
      expect(page.nextCursor).toBe(encodeKeysetCursor(reports[1]));
    });

    it("throws NotFoundException when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      await expect(service.listReports(eventId, callerId, {})).rejects.toThrow(
        new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId)),
      );
    });

    it.each([AccessLevel.PARTICIPANT, AccessLevel.VIEWER])(
      "tells a %s that only organizers can read the reports",
      async (accessLevel) => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(accessLevel));

        await expect(service.listReports(eventId, callerId, {})).rejects.toMatchObject({
          response: { code: "ORGANIZER_ONLY" },
        });
        expect(prisma.report.findMany).not.toHaveBeenCalled();
      },
    );

    it("gives a caller who isn't a member the bare 403", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(null));

      await expect(service.listReports(eventId, callerId, {})).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.report.findMany).not.toHaveBeenCalled();
    });
  });

  describe("resolveReport", () => {
    const reporterId = "99999999-9999-9999-9999-999999999999";
    const reportFor = (accessLevel: AccessLevel | null, overrides: Partial<Report> = {}) => ({
      ...buildReport({ reporterId, ...overrides }),
      event: { ...event, eventAccesses: accessLevel ? [access(callerId, accessLevel)] : [] },
    });
    const s3Key = `photos/${uploaderId}/${eventId}/${photoId}`;
    const resolvedAs = (status: ReportStatus) =>
      buildReport({ reporterId, status, resolvedById: callerId, resolvedAt: now });

    const setup = (report = reportFor(AccessLevel.ORGANIZER), status: ReportStatus = ReportStatus.ACTIONED) => {
      prisma.report.findUnique.mockResolvedValue(report);
      prisma.photo.findUnique.mockResolvedValue({ id: photoId, s3Key } as never);
      prisma.report.updateManyAndReturn.mockResolvedValue([resolvedAs(status)]);
      // No other report on the target unless a test says so.
      prisma.report.findMany.mockResolvedValue([]);
      prisma.report.updateMany.mockResolvedValue({ count: 2 });
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      prisma.eventAccess.deleteMany.mockResolvedValue({ count: 1 });
    };
    /** The event as it is under its lock, which photos=DELETE looks at: open, and not held by the platform. */
    const lockedAs = (state: object = {}) =>
      prisma.$queryRaw.mockResolvedValueOnce([
        {
          suspendedAt: null,
          underReviewAt: null,
          galleryOpensAt: new Date("2026-01-01T00:00:00.000Z"),
          galleryClosesAt: null,
          galleryClosedAt: null,
          ...state,
        },
      ]);

    it("answers 404 for a report whose event has been deleted: it is a record, not a queue item", async () => {
      prisma.report.findUnique.mockResolvedValue({ ...buildReport({ eventId: null }), event: null } as never);

      await expect(service.resolveReport(reportId, callerId, "DISMISS")).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("gives an organizer the bare 403 for a child-safety report: it isn't theirs to see", async () => {
      setup(reportFor(AccessLevel.ORGANIZER, { reason: ReportReason.CHILD_SAFETY, queue: "PLATFORM" }));

      const failure = await service.resolveReport(reportId, callerId, "DISMISS").catch((e: unknown) => e);

      expect(failure).toBeInstanceOf(ForbiddenException);
      expect((failure as ForbiddenException).getResponse()).not.toHaveProperty("code", "ORGANIZER_ONLY");
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("refuses any verdict in a suspended event with 403 EVENT_SUSPENDED", async () => {
      setup({
        ...reportFor(AccessLevel.ORGANIZER),
        event: { ...event, suspendedAt: new Date(), eventAccesses: [access(callerId, AccessLevel.ORGANIZER)] },
      } as never);

      await expect(service.resolveReport(reportId, callerId, "REMOVE_MEMBER")).rejects.toMatchObject({
        response: { code: "EVENT_SUSPENDED" },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("refuses a report with the platform with 403 REPORT_ESCALATED, changing nothing", async () => {
      setup(reportFor(AccessLevel.ORGANIZER, { queue: "PLATFORM" }));

      await expect(service.resolveReport(reportId, callerId, "DISMISS")).rejects.toMatchObject({
        response: { code: "REPORT_ESCALATED" },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("refuses an organizer resolving a report they filed, with 403 CANNOT_RESOLVE_OWN_REPORT", async () => {
      setup(reportFor(AccessLevel.ORGANIZER, { reporterId: callerId }));

      await expect(service.resolveReport(reportId, callerId, "DISMISS")).rejects.toMatchObject({
        response: { code: "CANNOT_RESOLVE_OWN_REPORT" },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    describe("DISMISS of a severe report", () => {
      const moved = (id: string) => ({
        id,
        eventId,
        targetType: "PHOTO",
        photoId,
        reportedUserId: uploaderId,
        reason: "NUDITY_OR_SEXUAL",
      });

      it("hands it to the platform instead of closing it, and dismisses the others that aren't severe", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { reason: ReportReason.NUDITY_OR_SEXUAL }));
        prisma.$queryRaw.mockResolvedValue([moved(reportId)]);
        prisma.report.findUniqueOrThrow.mockResolvedValue(buildReport({ queue: "PLATFORM" }));

        await expect(service.resolveReport(reportId, callerId, "DISMISS")).resolves.toMatchObject({
          status: "OPEN",
          queue: "PLATFORM",
        });

        expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
        const [, reason, ids] = prisma.$queryRaw.mock.calls[0] as unknown as [unknown, string, string[]];
        expect(ids).toEqual([reportId]);
        expect(reason).toBe("SEVERE_DISMISSED");
        expect(prisma.report.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({ data: expect.objectContaining({ status: "DISMISSED" }) as unknown }),
        );
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ event: "report.escalated", escalationReasons: ["severe_dismissed"] }),
          expect.any(String),
        );
      });

      it("rolls the move back when the moved report can't be read, so the organizer can try again", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { reason: ReportReason.VIOLENCE }));
        prisma.$queryRaw.mockResolvedValue([moved(reportId)]);
        prisma.report.findUniqueOrThrow.mockRejectedValue(new Error("connection reset"));

        await expect(service.resolveReport(reportId, callerId, "DISMISS")).rejects.toThrow("connection reset");
        await expect(prisma.$transaction.mock.results[0].value).rejects.toThrow("connection reset");
        expect(logger.warn).not.toHaveBeenCalled();
      });

      it("answers 409 when someone else acted on it first", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { reason: ReportReason.VIOLENCE }));
        prisma.$queryRaw.mockResolvedValue([]);

        await expect(service.resolveReport(reportId, callerId, "DISMISS")).rejects.toMatchObject({
          response: { code: "REPORT_ALREADY_RESOLVED" },
        });
      });
    });

    it("moves other severe reports on the target to the platform when a minor one is dismissed", async () => {
      setup(reportFor(AccessLevel.ORGANIZER), ReportStatus.DISMISSED);
      prisma.report.findMany.mockResolvedValue([{ id: "severe-1" }] as never);
      prisma.$queryRaw.mockResolvedValue([
        { id: "severe-1", eventId, targetType: "PHOTO", photoId, reportedUserId: uploaderId, reason: "VIOLENCE" },
      ]);

      await service.resolveReport(reportId, callerId, "DISMISS");

      const [, reason, ids] = prisma.$queryRaw.mock.calls[0] as unknown as [unknown, string, string[]];
      expect(ids).toEqual(["severe-1"]);
      expect(reason).toBe("SEVERE_DISMISSED");
    });

    describe("REMOVE_PHOTO", () => {
      it("deletes the photo and closes every OPEN report on it as ACTIONED, in one transaction", async () => {
        setup();

        await expect(service.resolveReport(reportId, callerId, "REMOVE_PHOTO")).resolves.toEqual(
          resolvedAs(ReportStatus.ACTIONED),
        );

        const resolution = {
          status: "ACTIONED",
          closedReason: "PHOTO_REMOVED",
          closedByRole: "ORGANIZER",
          resolvedById: callerId,
          resolvedAt: expect.any(Date) as unknown,
        };
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(prisma.report.updateManyAndReturn).toHaveBeenCalledWith({
          where: { id: reportId, status: "OPEN", queue: "ORGANIZERS" },
          data: resolution,
        });
        expect(prisma.report.updateMany).toHaveBeenCalledWith({
          where: { AND: [{ id: { not: reportId } }, { status: "OPEN" }, { queue: "ORGANIZERS" }, { photoId }] },
          data: resolution,
        });
        expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: photoId } });
        expect(prisma.eventAccess.deleteMany).not.toHaveBeenCalled();
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            event: "report.resolved",
            action: "REMOVE_PHOTO",
            resolution: "ACTIONED",
            closedReports: 3,
            removedPhotoId: photoId,
            removedMemberId: null,
            audit: true,
          }),
          "Report resolved",
        );
      });

      it("deletes the photo's object after the rows are gone", async () => {
        setup();

        await service.resolveReport(reportId, callerId, "REMOVE_PHOTO");

        expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives(s3Key));
        expect(s3Service.deleteObjects.mock.invocationCallOrder[0]).toBeGreaterThan(
          prisma.photo.deleteMany.mock.invocationCallOrder[0],
        );
      });

      it("keeps the photo's object and its derived copies when its evidence copy fails", async () => {
        setup();
        evidenceService.preserveBeforeDelete.mockResolvedValue({ deletable: [], retained: [s3Key] });

        await service.resolveReport(reportId, callerId, "REMOVE_PHOTO");

        expect(evidenceService.preserveBeforeDelete).toHaveBeenCalledWith([s3Key]);
        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      });

      it("still succeeds when S3 fails, leaving the object to the orphan reconciler", async () => {
        setup();
        s3Service.deleteObjects.mockRejectedValue(new Error("s3 down"));

        await expect(service.resolveReport(reportId, callerId, "REMOVE_PHOTO")).resolves.toBeDefined();
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ event: "report.photo_object_retained", photoId }),
          expect.any(String),
        );
      });

      it("rejects REMOVE_PHOTO on a report about a member", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { targetType: ReportTargetType.MEMBER, photoId: null }));

        await expect(service.resolveReport(reportId, callerId, "REMOVE_PHOTO")).rejects.toThrow(
          new BadRequestException('action "REMOVE_PHOTO" must be used on photo reports only'),
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it("answers 422 when the photo was already deleted, pointing the organizer at DISMISS", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { photoId: null }));

        await expect(service.resolveReport(reportId, callerId, "REMOVE_PHOTO")).rejects.toMatchObject({
          response: { code: "REPORTED_PHOTO_GONE" },
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });
    });

    describe("REMOVE_MEMBER", () => {
      it("removes the member and, keeping their photos, closes only the member reports about them", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { targetType: ReportTargetType.MEMBER, photoId: null }));

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER");

        // Reports on their photos stay OPEN: closing them would show the photos again.
        expect(prisma.report.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              AND: [
                { id: { not: reportId } },
                { status: "OPEN" },
                { queue: "ORGANIZERS" },
                { eventId, reportedUserId: uploaderId, OR: [{ targetType: "MEMBER" }] },
              ],
            },
          }),
        );
        expect(prisma.eventAccess.deleteMany).toHaveBeenCalledWith({ where: { eventId, userId: uploaderId } });
        expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ action: "REMOVE_MEMBER", removedMemberId: uploaderId, removedPhotoId: null }),
          "Report resolved",
        );
      });

      it("records MEMBER_REMOVED by an ORGANIZER on every report it closes", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { targetType: ReportTargetType.MEMBER, photoId: null }));

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER");

        const closure = { status: "ACTIONED", closedReason: "MEMBER_REMOVED", closedByRole: "ORGANIZER" };
        expect(prisma.report.updateManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({ data: expect.objectContaining(closure) as unknown }),
        );
        expect(prisma.report.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({ data: expect.objectContaining(closure) as unknown }),
        );
      });

      it("on a photo report, keeping their photos, closes the member reports and the deleted photo's reports", async () => {
        setup();

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER");

        expect(prisma.report.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              AND: [
                { id: { not: reportId } },
                { status: "OPEN" },
                { queue: "ORGANIZERS" },
                { eventId, reportedUserId: uploaderId, OR: [{ targetType: "MEMBER" }, { photoId }] },
              ],
            },
          }),
        );
      });

      it("with DELETE closes every OPEN report about them in the event, photos included, since those go too", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { targetType: ReportTargetType.MEMBER, photoId: null }));
        prisma.photo.findMany.mockResolvedValue([]);
        lockedAs();

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER", "DELETE");

        expect(prisma.report.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              AND: [
                { id: { not: reportId } },
                { status: "OPEN" },
                { queue: "ORGANIZERS" },
                { eventId, reportedUserId: uploaderId },
              ],
            },
          }),
        );
      });

      it("logs the removed member's severe reports it moved to the platform", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { targetType: ReportTargetType.MEMBER, photoId: null }));
        const moved = {
          id: "r-filed",
          eventId,
          targetType: "PHOTO",
          photoId: "77777777-7777-4777-8777-777777777777",
          reportedUserId: callerId,
          reason: "VIOLENCE",
        };
        prisma.report.findMany.mockResolvedValue([{ id: moved.id }] as never);
        prisma.$queryRaw.mockResolvedValue([moved]);

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER");

        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            event: "report.moved_to_platform",
            reportId: moved.id,
            escalationReasons: ["severe_dismissed"],
            callerId,
          }),
          "Report moved to the platform",
        );
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({
            event: "report.escalated",
            reportId: moved.id,
            escalationReasons: ["severe_dismissed"],
          }),
          "Report needs platform attention",
        );
      });

      it("also deletes the reported photo when the report is about one, so it does not reappear", async () => {
        setup();

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER");

        expect(prisma.eventAccess.deleteMany).toHaveBeenCalledWith({ where: { eventId, userId: uploaderId } });
        expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: photoId } });
        expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives(s3Key));
      });

      it("removes the member even when the reported photo is already gone", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { photoId: null }));

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER");

        expect(prisma.eventAccess.deleteMany).toHaveBeenCalled();
        expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      });

      it("bans the removed member from rejoining the event", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { targetType: ReportTargetType.MEMBER, photoId: null }));

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER");

        expect(prisma.eventBan.upsert).toHaveBeenCalledWith({
          where: { eventId_userId: { eventId, userId: uploaderId } },
          create: { eventId, userId: uploaderId, bannedById: callerId },
          update: {},
        });
      });

      it("keeps the member's other photos unless the organizer asks to delete them", async () => {
        setup();

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER");

        // Only the reported photo goes; nothing else is looked up.
        expect(prisma.photo.findMany).not.toHaveBeenCalled();
        expect(prisma.photo.deleteMany).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ memberPhotos: "KEEP", memberPhotosDeleted: 0 }),
          "Report resolved",
        );
      });

      it("with photos=DELETE, deletes the member's other photos in the event and purges them after the commit", async () => {
        setup();
        prisma.photo.findMany.mockResolvedValue([
          { id: "dddddddd-dddd-dddd-dddd-dddddddddddd", s3Key: "photos/d", sizeBytes: 1000 },
        ] as never);
        prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
        lockedAs();

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER", "DELETE");

        // The reported photo is deleted on its own path, so it is left out here.
        expect(prisma.photo.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { eventId, addedById: uploaderId, id: { notIn: [photoId] } } }),
        );
        expect(prisma.photo.deleteMany).toHaveBeenCalledWith({
          where: { id: { in: ["dddddddd-dddd-dddd-dddd-dddddddddddd"] } },
        });
        expect(photoPurgeService.purgeObjects).toHaveBeenCalledWith(["photos/d"], {
          event: "event.member.photos_purged",
          eventId,
          callerId,
          targetUserId: uploaderId,
          reportId,
        });
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ memberPhotos: "DELETE", memberPhotosDeleted: 1 }),
          "Report resolved",
        );
      });

      it.each([
        ["EVENT_UNDER_REVIEW", { underReviewAt: new Date() }],
        ["EVENT_SUSPENDED", { suspendedAt: new Date() }],
      ])("with photos=DELETE is refused with %s and changes nothing", async (code, state) => {
        setup();
        lockedAs(state);

        await expect(service.resolveReport(reportId, callerId, "REMOVE_MEMBER", "DELETE")).rejects.toMatchObject({
          response: { code },
        });
        expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
        expect(prisma.eventAccess.deleteMany).not.toHaveBeenCalled();
        expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      });

      it("with photos=DELETE in a closed gallery keeps their photos, and leaves the reports on them open", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { targetType: ReportTargetType.MEMBER, photoId: null }));
        lockedAs({ galleryClosesAt: new Date("2026-01-02T00:00:00.000Z") });

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER", "DELETE");

        expect(prisma.eventAccess.deleteMany).toHaveBeenCalled();
        expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
        const where = prisma.report.updateMany.mock.calls[0][0].where as { AND: object[] };
        expect(where.AND.at(-1)).toEqual({ eventId, reportedUserId: uploaderId, OR: [{ targetType: "MEMBER" }] });
      });

      it.each(["REMOVE_PHOTO", "REMOVE_MEMBER"] as const)(
        "%s still removes the reported photo during a review: its evidence copy is made first",
        async (action) => {
          const report = reportFor(AccessLevel.ORGANIZER);
          setup({ ...report, event: { ...report.event, underReviewAt: now } });

          await service.resolveReport(reportId, callerId, action);

          expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: photoId } });
          expect(evidenceService.preserveBeforeDelete).toHaveBeenCalledWith([s3Key]);
        },
      );

      it("answers 422 when the reported account no longer exists", async () => {
        setup(
          reportFor(AccessLevel.ORGANIZER, {
            targetType: ReportTargetType.MEMBER,
            photoId: null,
            reportedUserId: null,
          }),
        );

        await expect(service.resolveReport(reportId, callerId, "REMOVE_MEMBER")).rejects.toMatchObject({
          response: { code: "REPORTED_MEMBER_GONE" },
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });
    });

    describe("DISMISS", () => {
      it("closes every OPEN report on the photo as DISMISSED and removes nothing", async () => {
        setup(reportFor(AccessLevel.ORGANIZER), ReportStatus.DISMISSED);

        await expect(service.resolveReport(reportId, callerId, "DISMISS")).resolves.toEqual(
          resolvedAs(ReportStatus.DISMISSED),
        );

        expect(prisma.report.updateMany).toHaveBeenCalledWith({
          where: {
            AND: [
              {
                AND: [
                  { id: { not: reportId } },
                  { status: "OPEN" },
                  { queue: "ORGANIZERS" },
                  { OR: [{ reporterId: null }, { reporterId: { not: callerId } }] },
                  { photoId },
                ],
              },
              { reason: { notIn: ["NUDITY_OR_SEXUAL", "VIOLENCE", "CHILD_SAFETY", "NON_CONSENSUAL_INTIMATE_IMAGE"] } },
            ],
          },
          data: {
            status: "DISMISSED",
            closedReason: "DISMISSED",
            closedByRole: "ORGANIZER",
            resolvedById: callerId,
            resolvedAt: expect.any(Date) as unknown,
          },
        });
        expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
        expect(prisma.eventAccess.deleteMany).not.toHaveBeenCalled();
        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      });

      it("closes only the member reports about that member, not reports on their photos", async () => {
        setup(
          reportFor(AccessLevel.ORGANIZER, { targetType: ReportTargetType.MEMBER, photoId: null }),
          ReportStatus.DISMISSED,
        );

        await service.resolveReport(reportId, callerId, "DISMISS");

        expect(prisma.report.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              AND: [
                {
                  AND: [
                    { id: { not: reportId } },
                    { status: "OPEN" },
                    { queue: "ORGANIZERS" },
                    { OR: [{ reporterId: null }, { reporterId: { not: callerId } }] },
                    { eventId, targetType: "MEMBER", reportedUserId: uploaderId },
                  ],
                },
                {
                  reason: { notIn: ["NUDITY_OR_SEXUAL", "VIOLENCE", "CHILD_SAFETY", "NON_CONSENSUAL_INTIMATE_IMAGE"] },
                },
              ],
            },
          }),
        );
      });

      it("closes just the one report when its target is gone", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { photoId: null }), ReportStatus.DISMISSED);

        await service.resolveReport(reportId, callerId, "DISMISS");

        expect(prisma.report.updateMany).not.toHaveBeenCalled();
        expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ closedReports: 1 }), "Report resolved");
      });
    });

    it.each(["REMOVE_PHOTO", "DISMISS"] as const)("rejects photos with %s, which removes no member", async (action) => {
      await expect(service.resolveReport(reportId, callerId, action, "DELETE")).rejects.toThrow(
        new BadRequestException('photos "DELETE" must be sent only with REMOVE_MEMBER'),
      );
      expect(prisma.report.findUnique).not.toHaveBeenCalled();
    });

    it("throws NotFoundException when the report does not exist", async () => {
      prisma.report.findUnique.mockResolvedValue(null);

      await expect(service.resolveReport(reportId, callerId, "DISMISS")).rejects.toThrow(
        new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Report", "ID", reportId)),
      );
    });

    it.each([AccessLevel.PARTICIPANT, AccessLevel.VIEWER])(
      "tells a %s that only organizers can resolve reports",
      async (accessLevel) => {
        setup(reportFor(accessLevel));

        await expect(service.resolveReport(reportId, callerId, "DISMISS")).rejects.toMatchObject({
          response: { code: "ORGANIZER_ONLY" },
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it("gives a caller who isn't a member the bare 403", async () => {
      setup(reportFor(null));

      await expect(service.resolveReport(reportId, callerId, "DISMISS")).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("gives an organizer the bare 403 for a report about the event itself, which only the platform resolves", async () => {
      setup(reportFor(AccessLevel.ORGANIZER, { targetType: ReportTargetType.EVENT, photoId: null }));

      await expect(service.resolveReport(reportId, callerId, "DISMISS")).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each([
      ["a report about themselves", { targetType: ReportTargetType.MEMBER, photoId: null }],
      ["a report about their own photo", {}],
    ])("does not let an organizer resolve %s", async (_label, overrides) => {
      setup(reportFor(AccessLevel.ORGANIZER, { ...overrides, reportedUserId: callerId }));

      // The ability itself leaves such a report out (reports.abilities.ts), so
      // the refusal comes from the CASL check, before the report is looked at.
      await expect(service.resolveReport(reportId, callerId, "DISMISS")).rejects.toMatchObject({
        response: { code: "ORGANIZER_ONLY" },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("answers 409 and removes nothing when the report was already resolved, including by a concurrent request", async () => {
      setup();
      // The OPEN guard in the UPDATE matched nothing, which rolls the transaction back.
      prisma.report.updateManyAndReturn.mockResolvedValue([]);

      await expect(service.resolveReport(reportId, callerId, "REMOVE_PHOTO")).rejects.toMatchObject({
        response: { code: "REPORT_ALREADY_RESOLVED" },
      });
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    describe("pushes", () => {
      const photoUploadedBy = (addedById: string | null) =>
        prisma.photo.findUnique.mockResolvedValue({ id: photoId, s3Key, addedById } as never);

      it("sends PHOTO_REMOVED to the uploader after REMOVE_PHOTO, and nothing when the uploader's account is gone", async () => {
        setup();
        photoUploadedBy(uploaderId);

        await service.resolveReport(reportId, callerId, "REMOVE_PHOTO");

        expect(pushes()).toEqual([[NotificationType.PHOTO_REMOVED, [uploaderId], { eventId, photoId }]]);

        notifications.notify.mockClear();
        setup(reportFor(AccessLevel.ORGANIZER, { reportedUserId: null }));
        photoUploadedBy(null);

        await service.resolveReport(reportId, callerId, "REMOVE_PHOTO");

        expect(prisma.photo.deleteMany).toHaveBeenCalledTimes(2);
        expect(notifications.notify).not.toHaveBeenCalled();
      });

      it("sends MEMBER_REMOVED with the report id to the removed member, and nothing else on a report about their photo", async () => {
        setup(reportFor(AccessLevel.ORGANIZER, { targetType: ReportTargetType.MEMBER, photoId: null }));

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER");

        expect(pushes()).toEqual([[NotificationType.MEMBER_REMOVED, [uploaderId], { eventId, reportId }]]);

        notifications.notify.mockClear();
        setup();
        photoUploadedBy(uploaderId);

        await service.resolveReport(reportId, callerId, "REMOVE_MEMBER");

        expect(pushes()).toEqual([[NotificationType.MEMBER_REMOVED, [uploaderId], { eventId, reportId }]]);
      });

      it("sends no push on a dismissal, severe or not", async () => {
        setup(reportFor(AccessLevel.ORGANIZER), ReportStatus.DISMISSED);
        photoUploadedBy(uploaderId);

        await service.resolveReport(reportId, callerId, "DISMISS");

        // A severe report is handed to the platform instead.
        setup(reportFor(AccessLevel.ORGANIZER, { reason: ReportReason.NUDITY_OR_SEXUAL }));
        photoUploadedBy(uploaderId);
        prisma.$queryRaw.mockResolvedValue([
          {
            id: reportId,
            eventId,
            targetType: "PHOTO",
            photoId,
            reportedUserId: uploaderId,
            reason: "NUDITY_OR_SEXUAL",
          },
        ]);
        prisma.report.findUniqueOrThrow.mockResolvedValue(buildReport({ queue: "PLATFORM" }));

        await expect(service.resolveReport(reportId, callerId, "DISMISS")).resolves.toMatchObject({
          queue: "PLATFORM",
        });

        expect(notifications.notify).not.toHaveBeenCalled();
        expect(notifications.kick).not.toHaveBeenCalled();
      });

      it("fails the verdict, deleting nothing from storage, when its push can't be queued", async () => {
        setup();
        photoUploadedBy(uploaderId);
        notifications.notify.mockRejectedValueOnce(new Error("connection reset"));

        await expect(service.resolveReport(reportId, callerId, "REMOVE_PHOTO")).rejects.toThrow("connection reset");

        expect(notifications.kick).not.toHaveBeenCalled();
        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
        expect(logger.info).not.toHaveBeenCalled();
      });

      it("sends the queued push once the verdict is committed", async () => {
        setup();
        photoUploadedBy(uploaderId);
        notifications.notify.mockResolvedValue(1);
        const tx = ownTransactionClient();

        await service.resolveReport(reportId, callerId, "REMOVE_PHOTO");

        expect((notifications.notify.mock.calls as [unknown][])[0][0]).toBe(tx);

        expect(notifications.kick).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe("resolveAsPlatform", () => {
    const moderatorId = "99999999-9999-9999-9999-999999999999";
    const loadedReport = (overrides: Partial<Report> = {}) => ({
      ...buildReport({ queue: "PLATFORM", ...overrides }),
      evidence: { objectS3Key: `photos/${uploaderId}/${eventId}/${photoId}` },
    });

    /**
     * Whether a report `where` selects the row: AND, OR, NOT, equality and the
     * not/in/notIn operators on the report's own columns. Anything else throws,
     * so a sweep it can't read never passes as "selects nothing".
     */
    const selects = (row: Report, where: Prisma.ReportWhereInput): boolean =>
      Object.entries(where).every(([key, condition]) => {
        if (condition === undefined) return true;
        if (key === "AND") return [condition].flat().every((part) => selects(row, part as Prisma.ReportWhereInput));
        if (key === "OR") return (condition as Prisma.ReportWhereInput[]).some((part) => selects(row, part));
        if (key === "NOT") return ![condition].flat().some((part) => selects(row, part as Prisma.ReportWhereInput));
        if (!(key in row)) throw new Error(`selects() can't read the filter on ${key}`);
        const value = row[key as keyof Report];
        if (condition === null || typeof condition !== "object" || condition instanceof Date) {
          return value === condition;
        }
        return Object.entries(condition).every(([operator, operand]) => {
          if (operator === "equals") return value === operand;
          if (operator === "not") return value !== operand;
          if (operator === "in") return (operand as unknown[]).includes(value);
          if (operator === "notIn") return !(operand as unknown[]).includes(value);
          throw new Error(`selects() can't read ${key}.${operator}`);
        });
      });

    beforeEach(() => {
      prisma.photo.findUnique.mockResolvedValue({ id: photoId, s3Key: "photos/k" } as never);
      prisma.report.updateManyAndReturn.mockResolvedValue([buildReport({ status: ReportStatus.ACTIONED })]);
      prisma.report.findMany.mockResolvedValue([]);
      prisma.report.count.mockResolvedValue(0);
      prisma.reportEvidence.findMany.mockResolvedValue([]);
      prisma.reportFormerOrganizer.findMany.mockResolvedValue([]);
      prisma.eventAccess.findMany.mockResolvedValue([]);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
    });

    describe("a moderator's own case", () => {
      beforeEach(() => {
        prisma.report.findUnique.mockResolvedValue(loadedReport() as never);
        // None had to move to the platform.
        prisma.$queryRaw.mockResolvedValue([]);
      });

      it.each([
        ["filed one of the reports the verdict closes", { reporterId: moderatorId, reportedUserId: uploaderId }],
        ["are reported in one of them", { reporterId: callerId, reportedUserId: moderatorId }],
      ])("isn't theirs to settle when they %s", async (_case, report) => {
        prisma.report.findMany.mockResolvedValue([report] as never);

        await expect(service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO")).rejects.toMatchObject({
          response: { code: "CANNOT_RESOLVE_OWN_REPORT" },
        });
        expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
        expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      });

      it("includes a report about an event they organize", async () => {
        prisma.report.findUnique.mockResolvedValue(
          loadedReport({ targetType: ReportTargetType.EVENT, photoId: null, reportedUserId: null }) as never,
        );
        prisma.eventAccess.findMany.mockResolvedValue([{ userId: moderatorId }] as never);

        await expect(service.resolveAsPlatform(reportId, moderatorId, "DISMISS")).rejects.toMatchObject({
          response: { code: "CANNOT_RESOLVE_OWN_REPORT" },
        });
      });
    });

    it("removes the photo and closes every OPEN report on it, in either queue, as the platform", async () => {
      prisma.report.findUnique.mockResolvedValue(loadedReport() as never);
      prisma.report.updateManyAndReturn
        .mockResolvedValueOnce([buildReport({ status: ReportStatus.ACTIONED })])
        .mockResolvedValueOnce([{ id: "other" }] as never);

      await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO");

      const closure = {
        status: "ACTIONED",
        closedReason: "PHOTO_REMOVED",
        closedByRole: "PLATFORM",
        resolvedByStaffId: moderatorId,
        resolvedAt: expect.any(Date) as unknown,
      };
      expect(prisma.report.updateManyAndReturn).toHaveBeenNthCalledWith(1, {
        where: { id: reportId, status: "OPEN" },
        data: closure,
      });
      expect(prisma.report.updateManyAndReturn).toHaveBeenNthCalledWith(2, {
        where: {
          AND: [{ id: { not: reportId } }, { status: "OPEN" }, { photoId }, { OR: [NOT_JUDGED_ON_ITS_OWN] }],
        },
        data: closure,
        select: { id: true },
      });
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: photoId } });
      expect(evidenceService.preserveBeforeDelete).toHaveBeenCalledWith(["photos/k"]);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives("photos/k"));
      // Every report it closed is offered; only actioned, unheld intimate-image ones lose their copy.
      expect(evidenceService.discardImages).toHaveBeenCalledWith([reportId, "other"]);
    });

    it("upholds the reports on a photo that is already gone, finding them by their snapshot", async () => {
      prisma.report.findUnique.mockResolvedValue(loadedReport({ photoId: null }) as never);

      await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO");

      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      expect(prisma.report.updateManyAndReturn).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: {
            AND: [
              { id: { not: reportId } },
              { status: "OPEN" },
              { evidence: { is: { objectS3Key: `photos/${uploaderId}/${eventId}/${photoId}` } } },
              { OR: [NOT_JUDGED_ON_ITS_OWN] },
            ],
          },
        }),
      );
    });

    it("deletes the evidence copies of an intimate image it removes, keeping the hash", async () => {
      prisma.report.findUnique.mockResolvedValue(
        loadedReport({ reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE }) as never,
      );
      prisma.report.updateManyAndReturn
        .mockResolvedValueOnce([buildReport({ status: ReportStatus.ACTIONED })])
        .mockResolvedValueOnce([{ id: "other" }] as never);

      await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO");

      expect(evidenceService.discardImages).toHaveBeenCalledWith([reportId, "other"]);
    });

    it("discards nothing on a dismissal", async () => {
      prisma.report.findUnique.mockResolvedValue(
        loadedReport({ reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE }) as never,
      );

      await service.resolveAsPlatform(reportId, moderatorId, "DISMISS");

      expect(evidenceService.discardImages).not.toHaveBeenCalled();
    });

    describe("other reports on the photo", () => {
      const other = (overrides: Partial<Report>) =>
        buildReport({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", reporterId: organizerA, ...overrides });

      /** Whether a verdict on a report filed for `actedOn` closes the other OPEN report too. */
      const closes = async (action: "DISMISS" | "REMOVE_PHOTO", actedOn: ReportReason, row: Report) => {
        prisma.report.findUnique.mockResolvedValue(loadedReport({ reason: actedOn }) as never);
        prisma.report.updateManyAndReturn.mockResolvedValueOnce([
          buildReport({ status: action === "DISMISS" ? ReportStatus.DISMISSED : ReportStatus.ACTIONED }),
        ]);

        await service.resolveAsPlatform(reportId, moderatorId, action);

        // Every write after the report acted on is a sweep of the other OPEN reports on the photo.
        const sweeps = prisma.report.updateManyAndReturn.mock.calls.slice(1).map(([args]) => args.where ?? {});
        return sweeps.some((where) => selects(row, where));
      };

      it.each([ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE, ReportReason.CHILD_SAFETY])(
        "leaves an open %s report open when the platform dismisses a different reason",
        async (reason) => {
          await expect(closes("DISMISS", ReportReason.SPAM, other({ reason, queue: "PLATFORM" }))).resolves.toBe(false);
        },
      );

      it("leaves a child-safety report open when the platform dismisses an intimate-image one", async () => {
        const childSafety = other({ reason: ReportReason.CHILD_SAFETY, queue: "PLATFORM" });

        await expect(closes("DISMISS", ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE, childSafety)).resolves.toBe(false);
      });

      it("closes another intimate-image report when the platform dismisses one", async () => {
        const intimateImage = other({ reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE, queue: "PLATFORM" });

        await expect(closes("DISMISS", ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE, intimateImage)).resolves.toBe(true);
      });

      it("closes a report for any other reason with a dismissal", async () => {
        await expect(closes("DISMISS", ReportReason.SPAM, other({ reason: ReportReason.VIOLENCE }))).resolves.toBe(
          true,
        );
      });

      it("closes an intimate-image report when the platform removes the photo for a different reason", async () => {
        const intimateImage = other({ reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE, queue: "PLATFORM" });

        await expect(closes("REMOVE_PHOTO", ReportReason.SPAM, intimateImage)).resolves.toBe(true);
      });
    });

    it.each(["REMOVE_PHOTO", "REMOVE_MEMBER"] as const)(
      "refuses %s on a report about the event itself with 400",
      async (action) => {
        prisma.report.findUnique.mockResolvedValue(
          loadedReport({ targetType: ReportTargetType.EVENT, photoId: null, reportedUserId: null }) as never,
        );

        await expect(service.resolveAsPlatform(reportId, moderatorId, action)).rejects.toBeInstanceOf(
          BadRequestException,
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    describe("an intimate-image report on the event's cover", () => {
      const coverKey = `covers/${eventId}/reported`;
      const otherReportId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      const coverReport = {
        targetType: ReportTargetType.EVENT,
        photoId: null,
        reportedUserId: null,
        reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
      };

      beforeEach(() => {
        prisma.report.findUnique.mockResolvedValue({
          ...loadedReport(coverReport),
          evidence: { objectS3Key: coverKey },
        } as never);
        prisma.report.updateManyAndReturn
          .mockResolvedValueOnce([buildReport({ ...coverReport, status: ReportStatus.ACTIONED })])
          .mockResolvedValueOnce([{ id: otherReportId }] as never);
        prisma.event.updateMany.mockResolvedValue({ count: 1 });
      });

      it("removes the cover and closes the intimate-image reports on that cover only", async () => {
        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO");

        const actioned = expect.objectContaining({
          status: "ACTIONED",
          closedReason: "PHOTO_REMOVED",
          closedByRole: "PLATFORM",
          resolvedByStaffId: moderatorId,
        }) as unknown;
        expect(prisma.report.updateManyAndReturn).toHaveBeenNthCalledWith(1, {
          where: { id: reportId, status: "OPEN" },
          data: actioned,
        });
        expect(prisma.report.updateManyAndReturn).toHaveBeenNthCalledWith(2, {
          where: {
            AND: [
              { id: { not: reportId } },
              { status: "OPEN" },
              {
                eventId,
                targetType: "EVENT",
                reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
                evidence: { is: { objectS3Key: coverKey } },
              },
              { OR: [NOT_JUDGED_ON_ITS_OWN] },
            ],
          },
          data: actioned,
          select: { id: true },
        });
        expect(prisma.event.updateMany).toHaveBeenCalledWith({
          where: { id: eventId, coverS3Key: coverKey },
          data: { coverS3Key: null, coverSha256: null, coverUpdatedById: null },
        });
        expect(s3Service.deleteObject).toHaveBeenCalledWith(coverKey);
      });

      it("copies the cover to evidence, which hashes it, before the copies are discarded", async () => {
        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO");

        expect(evidenceService.preserveBeforeDelete).toHaveBeenCalledWith([coverKey]);
        expect(evidenceService.discardImages).toHaveBeenCalledWith([reportId, otherReportId]);
        const [preserved] = evidenceService.preserveBeforeDelete.mock.invocationCallOrder;
        const [discarded] = evidenceService.discardImages.mock.invocationCallOrder;
        expect(preserved).toBeLessThan(discarded);
      });

      it("leaves the event's present cover alone when an organizer has replaced the reported one", async () => {
        prisma.event.updateMany.mockResolvedValue({ count: 0 });

        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO");

        expect(s3Service.deleteObject).not.toHaveBeenCalled();
        // The reported image is still upheld as removed: its identical copies go.
        expect(evidenceService.discardImages).toHaveBeenCalledWith([reportId, otherReportId]);
      });

      it("keeps the verdict when the cover's object can't be deleted", async () => {
        s3Service.deleteObject.mockRejectedValueOnce(new Error("s3 down"));

        await expect(service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO")).resolves.toMatchObject({
          status: "ACTIONED",
        });
        expect(loggedEvents("warn")).toContain("report.cover_object_retained");
        expect(evidenceService.discardImages).toHaveBeenCalled();
      });

      it("answers 422 REPORTED_PHOTO_GONE when the event had no cover to report", async () => {
        prisma.report.findUnique.mockResolvedValue({
          ...loadedReport(coverReport),
          evidence: { objectS3Key: null },
        } as never);

        await expect(service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO")).rejects.toMatchObject({
          response: { code: "REPORTED_PHOTO_GONE" },
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it("removes nothing when the report is dismissed", async () => {
        // The event isn't under review, so the dismissal has no review to lift.
        prisma.$queryRaw.mockResolvedValue([{ underReviewAt: null }]);

        await service.resolveAsPlatform(reportId, moderatorId, "DISMISS");

        expect(prisma.event.updateMany).not.toHaveBeenCalled();
        expect(evidenceService.discardImages).not.toHaveBeenCalled();
      });
    });

    it("answers 409 for a report that is already closed", async () => {
      prisma.report.findUnique.mockResolvedValue(loadedReport({ status: ReportStatus.DISMISSED }) as never);

      await expect(service.resolveAsPlatform(reportId, moderatorId, "DISMISS")).rejects.toMatchObject({
        response: { code: "REPORT_ALREADY_RESOLVED" },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("refuses REMOVE_PHOTO on a member report that keeps no picture with 422", async () => {
      prisma.report.findUnique.mockResolvedValue({
        ...loadedReport({ targetType: ReportTargetType.MEMBER, photoId: null }),
        evidence: null,
      } as never);

      await expect(service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO")).rejects.toMatchObject({
        code: "REPORTED_PHOTO_GONE",
      });
      expect(prisma.photo.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each([
      ["photo", {}],
      ["member", { targetType: ReportTargetType.MEMBER, photoId: null }],
    ])("never lifts an event's review when dismissing a %s report", async (_label, overrides) => {
      prisma.report.findUnique.mockResolvedValue(loadedReport({ ...overrides, status: ReportStatus.OPEN }) as never);
      prisma.report.updateManyAndReturn.mockResolvedValue([buildReport({ ...overrides, status: "DISMISSED" })]);
      // The event is under review with no OPEN event report left: a lift would go through if it were tried.
      prisma.$queryRaw.mockResolvedValue([{ underReviewAt: now }]);
      prisma.report.count.mockResolvedValue(0);

      await service.resolveAsPlatform(reportId, moderatorId, "DISMISS");

      // The event row is neither locked nor read for a review, nor updated.
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.event.update).not.toHaveBeenCalled();
      expect(loggedEvents("info")).not.toContain("event.review.lifted");
    });

    describe("pushes", () => {
      beforeEach(() => {
        prisma.photo.findUnique.mockResolvedValue({ id: photoId, s3Key: "photos/k", addedById: uploaderId } as never);
        // What removing a member reads and writes; nothing else is about them.
        prisma.eventAccess.deleteMany.mockResolvedValue({ count: 1 });
        prisma.report.findMany.mockResolvedValue([]);
        prisma.report.updateMany.mockResolvedValue({ count: 0 });
        prisma.$queryRaw.mockResolvedValue([]);
      });

      it("sends PHOTO_REMOVED to the uploader and MEMBER_REMOVED to the removed member after a platform removal", async () => {
        prisma.report.findUnique.mockResolvedValue(loadedReport() as never);

        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO");

        expect(pushes()).toEqual([[NotificationType.PHOTO_REMOVED, [uploaderId], { eventId, photoId }]]);

        notifications.notify.mockClear();
        prisma.report.findUnique.mockResolvedValue(
          loadedReport({ targetType: ReportTargetType.MEMBER, photoId: null }) as never,
        );

        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_MEMBER");

        expect(pushes()).toEqual([[NotificationType.MEMBER_REMOVED, [uploaderId], { eventId, reportId }]]);
      });

      it("fails the platform's verdict, deleting nothing from storage, when its push can't be queued", async () => {
        prisma.report.findUnique.mockResolvedValue(loadedReport() as never);
        notifications.notify.mockRejectedValueOnce(new Error("connection reset"));

        await expect(service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO")).rejects.toThrow(
          "connection reset",
        );

        expect(notifications.kick).not.toHaveBeenCalled();
        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
        expect(evidenceService.discardImages).not.toHaveBeenCalled();
      });

      it("sends the platform's queued push once its verdict is committed", async () => {
        prisma.report.findUnique.mockResolvedValue(loadedReport() as never);
        notifications.notify.mockResolvedValue(1);
        const tx = ownTransactionClient();

        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO");

        expect((notifications.notify.mock.calls as [unknown][])[0][0]).toBe(tx);

        expect(notifications.kick).toHaveBeenCalledTimes(1);
      });

      it("sends no PHOTO_REMOVED when REMOVE_PHOTO upholds the reports on a photo that is already gone", async () => {
        prisma.report.findUnique.mockResolvedValue(loadedReport({ photoId: null }) as never);

        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO");

        expect(evidenceService.discardImages).toHaveBeenCalled();
        expect(notifications.notify).not.toHaveBeenCalled();
      });

      it("returns the resolved report when discarding an intimate image's evidence fails after the commit", async () => {
        prisma.report.findUnique.mockResolvedValue(
          loadedReport({ reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE }) as never,
        );
        evidenceService.discardImages.mockRejectedValueOnce(new Error("s3 down"));

        await expect(service.resolveAsPlatform(reportId, moderatorId, "REMOVE_PHOTO")).resolves.toEqual(
          buildReport({ status: ReportStatus.ACTIONED }),
        );
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ event: "report.evidence.copy_failed", reportId }),
          expect.any(String),
        );
      });
    });

    describe("REMOVE_MEMBER", () => {
      beforeEach(() => {
        prisma.eventAccess.deleteMany.mockResolvedValue({ count: 1 });
        prisma.eventAccess.findUnique.mockResolvedValue(null);
        prisma.report.findMany.mockResolvedValue([]);
        prisma.report.updateMany.mockResolvedValue({ count: 0 });
        prisma.$queryRaw.mockResolvedValue([]);
      });

      it("removes a member as the platform, banning them with the moderator recorded", async () => {
        prisma.report.findUnique.mockResolvedValue(
          loadedReport({ targetType: ReportTargetType.MEMBER, photoId: null }) as never,
        );

        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_MEMBER");

        expect(prisma.eventBan.upsert).toHaveBeenCalledWith(
          expect.objectContaining({ create: { eventId, userId: uploaderId, bannedByStaffId: moderatorId } }),
        );
      });

      it("keeping their photos, closes only the member reports about them, in either queue", async () => {
        prisma.report.findUnique.mockResolvedValue(
          loadedReport({ targetType: ReportTargetType.MEMBER, photoId: null }) as never,
        );

        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_MEMBER");

        expect(prisma.report.updateManyAndReturn).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            where: {
              AND: [
                { id: { not: reportId } },
                { status: "OPEN" },
                { eventId, reportedUserId: uploaderId, OR: [{ targetType: "MEMBER" }] },
                { OR: [NOT_JUDGED_ON_ITS_OWN] },
              ],
            },
          }),
        );
      });

      it("closes the removed member's own reports in the event as REPORTER_REMOVED by the PLATFORM", async () => {
        prisma.report.findUnique.mockResolvedValue(
          loadedReport({ targetType: ReportTargetType.MEMBER, photoId: null }) as never,
        );

        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_MEMBER");

        expect(prisma.report.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ eventId, reporterId: uploaderId, status: "OPEN" }) as unknown,
            data: expect.objectContaining({
              status: "DISMISSED",
              closedReason: "REPORTER_REMOVED",
              closedByRole: "PLATFORM",
              resolvedByStaffId: moderatorId,
            }) as unknown,
          }),
        );
      });

      it("refuses to remove the event's only organizer, removing nothing", async () => {
        prisma.report.findUnique.mockResolvedValue(
          loadedReport({ targetType: ReportTargetType.MEMBER, photoId: null }) as never,
        );
        prisma.eventAccess.findUnique.mockResolvedValue({ accessLevel: AccessLevel.ORGANIZER } as never);
        prisma.eventAccess.count.mockResolvedValue(0);

        await expect(service.resolveAsPlatform(reportId, moderatorId, "REMOVE_MEMBER")).rejects.toMatchObject({
          response: { code: "LAST_ORGANIZER" },
        });
        // The others, without those whose account is suspended or being deleted.
        expect(prisma.eventAccess.count).toHaveBeenCalledWith({
          where: {
            eventId,
            accessLevel: "ORGANIZER",
            userId: { not: uploaderId },
            user: { suspendedAt: null, deletionStartedAt: null },
          },
        });
        expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
        expect(prisma.eventAccess.deleteMany).not.toHaveBeenCalled();
      });

      it("removes an organizer when another one remains", async () => {
        prisma.report.findUnique.mockResolvedValue(
          loadedReport({ targetType: ReportTargetType.MEMBER, photoId: null }) as never,
        );
        prisma.eventAccess.findUnique.mockResolvedValue({ accessLevel: AccessLevel.ORGANIZER } as never);
        prisma.eventAccess.count.mockResolvedValue(1);

        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_MEMBER");

        expect(prisma.eventAccess.deleteMany).toHaveBeenCalledWith({ where: { eventId, userId: uploaderId } });
      });

      it("answers 422 REPORTED_MEMBER_GONE for REMOVE_MEMBER when the reported account is gone", async () => {
        prisma.report.findUnique.mockResolvedValue(
          loadedReport({ targetType: ReportTargetType.MEMBER, photoId: null, reportedUserId: null }) as never,
        );

        await expect(service.resolveAsPlatform(reportId, moderatorId, "REMOVE_MEMBER")).rejects.toMatchObject({
          response: { code: "REPORTED_MEMBER_GONE" },
        });
        expect(prisma.eventAccess.findUnique).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it("closes the OPEN member reports about the member when REMOVE_MEMBER is given on a report whose photo is already gone", async () => {
        prisma.report.findUnique.mockResolvedValue(loadedReport({ photoId: null }) as never);

        await service.resolveAsPlatform(reportId, moderatorId, "REMOVE_MEMBER");

        expect(prisma.report.updateManyAndReturn).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            where: {
              AND: [
                { id: { not: reportId } },
                { status: "OPEN" },
                expect.objectContaining({
                  eventId,
                  reportedUserId: uploaderId,
                  OR: expect.arrayContaining([{ targetType: "MEMBER" }]) as unknown,
                }),
                { OR: [NOT_JUDGED_ON_ITS_OWN] },
              ],
            },
          }),
        );
      });
    });
  });

  describe("reportStaleReports", () => {
    const now = new Date("2026-06-12T12:00:00.000Z");
    const cutoff = new Date(now.getTime() - STALE_REPORT_AFTER_HOURS * 60 * 60 * 1000);
    const overdue = { status: "OPEN", queue: "PLATFORM", escalatedAt: { lt: cutoff }, overdueAlertedAt: null };

    beforeEach(() => {
      prisma.report.findMany.mockResolvedValue([]);
      prisma.report.count.mockResolvedValue(0);
      // pg_try_advisory_xact_lock: this replica gets the run.
      prisma.$queryRaw.mockResolvedValueOnce([{ locked: true }] as never);
    });

    it("checks nothing when another replica holds the stale-check lock", async () => {
      prisma.$queryRaw.mockReset();
      prisma.$queryRaw.mockResolvedValue([{ locked: false }] as never);

      await expect(service.reportStaleReports(now)).resolves.toEqual({
        stale: 0,
        movedToPlatform: 0,
        removalDueSoon: 0,
        removalOverdue: 0,
        reminded: 0,
        ranElsewhere: true,
      });
      const [sql, key] = prisma.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, string];
      expect(sql.join("?")).toContain("pg_try_advisory_xact_lock");
      expect(key).toBe("moderation:stale-reports");
      expect(prisma.report.findMany).not.toHaveBeenCalled();
      expect(prisma.report.updateMany).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("moves reports the organizers have left for 24 hours to the platform, and logs each move", async () => {
      prisma.report.findMany.mockResolvedValueOnce([{ id: "r-1" }] as never);
      prisma.$queryRaw.mockResolvedValue([
        { id: "r-1", eventId, targetType: "PHOTO", photoId, reportedUserId: uploaderId, reason: "SPAM" },
      ]);

      await expect(service.reportStaleReports(now)).resolves.toEqual({
        stale: 0,
        movedToPlatform: 1,
        removalDueSoon: 0,
        removalOverdue: 0,
        reminded: 0,
      });

      expect(prisma.report.findMany).toHaveBeenCalledWith({
        where: { status: "OPEN", queue: "ORGANIZERS", createdAt: { lt: cutoff } },
        select: { id: true },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "report.escalated",
          reportId: "r-1",
          escalationReasons: ["organizer_timeout"],
        }),
        expect.any(String),
      );
    });

    it("announces platform reports overdue since they got there once, with the exact count, and marks them", async () => {
      const stale = [
        {
          id: "r-1",
          eventId,
          escalatedAt: new Date("2026-06-10T09:00:00.000Z"),
          createdAt: new Date("2026-06-09T09:00:00.000Z"),
        },
        {
          id: "r-2",
          eventId: null,
          escalatedAt: new Date("2026-06-11T08:00:00.000Z"),
          createdAt: new Date("2026-06-11T08:00:00.000Z"),
        },
      ];
      prisma.report.count.mockResolvedValueOnce(7);
      prisma.report.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(stale as never)
        .mockResolvedValueOnce([{ id: "r-1" }, { id: "r-2" }] as never);
      prisma.$queryRaw.mockResolvedValueOnce([{ id: "r-1" }, { id: "r-2" }]);

      await expect(service.reportStaleReports(now)).resolves.toEqual({
        stale: 7,
        movedToPlatform: 0,
        removalDueSoon: 0,
        removalOverdue: 0,
        reminded: 0,
      });

      expect(prisma.report.count).toHaveBeenCalledWith({ where: overdue });
      expect(prisma.report.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: overdue, orderBy: { escalatedAt: "asc" }, take: 20 }),
      );
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "report.stale",
          stale: 7,
          reportIds: ["r-1", "r-2"],
          eventIds: [eventId],
          oldestEscalatedAt: stale[0].escalatedAt,
          ageDays: 3,
          severity: "ticket",
          audit: true,
        }),
        expect.any(String),
      );
      expect(prisma.report.updateMany).toHaveBeenCalledWith({
        where: { AND: [{ id: { in: ["r-1", "r-2"] } }, overdue] },
        data: { overdueAlertedAt: now },
      });
    });

    it("names each event once in the report.stale line and leaves out reports whose event is gone", async () => {
      const otherEventId = "77777777-7777-7777-7777-777777777777";
      const at = new Date("2026-06-10T09:00:00.000Z");
      const stale = [
        { id: "r-1", eventId, escalatedAt: at, createdAt: at },
        { id: "r-2", eventId, escalatedAt: at, createdAt: at },
        { id: "r-3", eventId: null, escalatedAt: at, createdAt: at },
        { id: "r-4", eventId: otherEventId, escalatedAt: at, createdAt: at },
      ];
      prisma.report.count.mockResolvedValueOnce(4);
      prisma.report.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce(stale as never);

      await service.reportStaleReports(now);

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "report.stale",
          stale: 4,
          reportIds: ["r-1", "r-2", "r-3", "r-4"],
          eventIds: [eventId, otherEventId],
        }),
        expect.any(String),
      );
    });

    it("logs nothing, and marks nothing, when no report is overdue", async () => {
      await expect(service.reportStaleReports(now)).resolves.toEqual({
        stale: 0,
        movedToPlatform: 0,
        removalDueSoon: 0,
        removalOverdue: 0,
        reminded: 0,
      });
      expect(logger.warn).not.toHaveBeenCalled();
      expect(prisma.report.updateMany).not.toHaveBeenCalled();
    });

    it("runs the removal-deadline check and the weekly reminder in the same run", async () => {
      const dueAt = new Date(now.getTime() + 6 * 60 * 60 * 1000);
      prisma.report.findMany
        .mockResolvedValueOnce([]) // organizer timeouts
        .mockResolvedValueOnce([]) // newly overdue sample
        .mockResolvedValueOnce([
          { id: "r-ncii", eventId, reason: "NON_CONSENSUAL_INTIMATE_IMAGE", queue: "PLATFORM", removalDueAt: dueAt },
        ] as never)
        .mockResolvedValueOnce([]) // the one to mark, settled in the meantime
        .mockResolvedValueOnce([]) // past the deadline
        .mockResolvedValueOnce([{ id: "r-old", eventId, createdAt: new Date("2026-06-01T12:00:00.000Z") }] as never);
      prisma.report.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);

      await expect(service.reportStaleReports(now)).resolves.toEqual({
        stale: 0,
        movedToPlatform: 0,
        removalDueSoon: 1,
        removalOverdue: 0,
        reminded: 1,
      });
      expect(loggedEvents("warn")).toEqual(["report.removal_due_soon", "report.stale"]);
    });
  });
});
