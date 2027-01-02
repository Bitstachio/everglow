import { prismaQuery } from "@casl/prisma";
import { ConfigService } from "@nestjs/config";
import { Prisma, PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { PHOTO_HASH_TIMEOUT_MS } from "src/photos/photos.constants";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { EvidenceService } from "./evidence.service";
import { IDENTICAL_COPIES_CHUNK_SIZE, IdenticalCopiesService, REMOVED_IMAGE_REPORTS } from "./identical-copies.service";
import { buildEvidenceServiceMock, EvidenceServiceMock } from "./testing/evidence-service.mock";

describe("IdenticalCopiesService", () => {
  const reportId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
  const moderatorId = "99999999-9999-9999-9999-999999999999";
  const sha256 = "ab".repeat(32);
  const now = new Date("2027-01-10T12:00:00.000Z");
  const day = 24 * 60 * 60 * 1000;

  let prisma: DeepMockProxy<PrismaClient>;
  let s3Service: { sha256OfObject: jest.Mock; deleteObjects: jest.Mock };
  let evidence: EvidenceServiceMock;
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let service: IdenticalCopiesService;

  const removedImage = (overrides: Record<string, unknown> = {}) => ({
    id: reportId,
    reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
    resolvedByStaffId: moderatorId,
    holdUntil: null,
    holdReason: null,
    evidence: { id: "ev-1", sha256, objectS3Key: null },
    ...overrides,
  });

  const copy = (n: number) => {
    const id = `${String(n).padStart(8, "0")}-1111-4222-8333-444444444444`;
    return {
      id,
      eventId: `event-${n}`,
      s3Key: `photos/uploader/event-${n}/${id}`,
      contentType: "image/jpeg",
      sizeBytes: 2048,
      addedById: `uploader-${n}`,
      event: { title: `Roll ${n}` },
    };
  };

  /** The rows `FOR UPDATE` finds: every photo asked for, but those `gone` since they were listed. */
  const locksAllBut = (...gone: string[]) =>
    prisma.$queryRaw.mockImplementation(((_sql: TemplateStringsArray, ids: Prisma.Sql) =>
      Promise.resolve(ids.values.filter((id) => !gone.includes(id as string)).map((id) => ({ id })))) as never);

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    // Nobody is a moderator, so no report is kept for a verdict of its own.
    prisma.staff.findMany.mockResolvedValue([]);
    locksAllBut();
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    prisma.report.create.mockImplementation(
      (args) => Promise.resolve({ id: `linked-${(args.data as { photoId: string }).photoId}` }) as never,
    );
    prisma.report.updateManyAndReturn.mockResolvedValue([]);
    prisma.photo.deleteMany.mockResolvedValue({ count: 0 });
    // Photos, covers and profile pictures: a test queues the copies it is about.
    prisma.photo.findMany.mockResolvedValue([]);
    prisma.event.findMany.mockResolvedValue([]);
    prisma.userDetails.findMany.mockResolvedValue([]);
    prisma.event.updateMany.mockResolvedValue({ count: 1 });
    prisma.userDetails.updateMany.mockResolvedValue({ count: 1 });
    s3Service = {
      sha256OfObject: jest.fn().mockResolvedValue(sha256),
      deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
    };
    evidence = buildEvidenceServiceMock();
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const config = { getOrThrow: jest.fn(() => 365) };
    service = new IdenticalCopiesService(
      prisma as unknown as PrismaService,
      s3Service as unknown as S3Service,
      config as unknown as ConfigService,
      evidence as unknown as EvidenceService,
      logger as unknown as PinoLogger,
    );
  });

  describe("findRemovedImages", () => {
    it("matches hashes of removed images closed within the window, or still held", async () => {
      prisma.reportEvidence.findMany.mockResolvedValue([{ sha256, reportId }] as never);

      const removed = await service.findRemovedImages([sha256, sha256, "cd".repeat(32)], now);

      expect(removed).toEqual(new Map([[sha256, reportId]]));
      expect(prisma.reportEvidence.findMany).toHaveBeenCalledWith({
        where: {
          sha256: { in: [sha256, "cd".repeat(32)] },
          report: {
            AND: [
              REMOVED_IMAGE_REPORTS,
              { OR: [{ resolvedAt: { gte: new Date(now.getTime() - 365 * day) } }, { holdUntil: { gt: now } }] },
            ],
          },
        },
        select: { sha256: true, reportId: true },
      });
    });

    describe("which reports count", () => {
      const resolvedAt = new Date(now.getTime() - 30 * day);
      const report = (overrides: Record<string, unknown>) => ({
        reason: "CHILD_SAFETY",
        targetType: "PHOTO",
        status: "ACTIONED",
        closedByRole: "PLATFORM",
        closedReason: "PHOTO_REMOVED",
        resolvedAt,
        holdUntil: null,
        ...overrides,
      });

      /** Whether the query's report filter keeps this report, as Postgres would. */
      const counts = async (row: Record<string, unknown>): Promise<boolean> => {
        prisma.reportEvidence.findMany.mockResolvedValue([]);
        await service.findRemovedImages([sha256], now);
        const [args] = prisma.reportEvidence.findMany.mock.calls[0] as [{ where: { report: object } }];
        const matches = prismaQuery(args.where.report as never) as (value: unknown) => boolean;
        return matches(row);
      };

      it.each([
        ["a child-safety photo the platform removed", {}],
        ["one removed with its uploader", { closedReason: "MEMBER_REMOVED" }],
        ["a cover removed as a copy", { targetType: "EVENT" }],
        ["a profile picture removed as a copy", { targetType: "MEMBER" }],
        [
          "one closed long ago but still held",
          { resolvedAt: new Date(now.getTime() - 400 * day), holdUntil: new Date(now.getTime() + day) },
        ],
        [
          "an actioned intimate image, on any target",
          { reason: "NON_CONSENSUAL_INTIMATE_IMAGE", targetType: "EVENT", closedReason: "EVENT_DELETED" },
        ],
      ])("counts %s", async (_, overrides) => {
        await expect(counts(report(overrides))).resolves.toBe(true);
      });

      it.each([
        ["an open child-safety report", { status: "OPEN", closedReason: null, closedByRole: null, resolvedAt: null }],
        ["a dismissed one", { status: "DISMISSED", closedReason: "DISMISSED" }],
        ["one closed because its event was deleted", { closedReason: "EVENT_DELETED" }],
        ["one about an event that was suspended", { targetType: "EVENT", closedReason: "EVENT_SUSPENDED" }],
        ["one about a member who was removed", { targetType: "MEMBER", closedReason: "MEMBER_REMOVED" }],
        ["one past the retention window and not held", { resolvedAt: new Date(now.getTime() - 400 * day) }],
        ["any other reason", { reason: "NUDITY_OR_SEXUAL" }],
      ])("doesn't count %s", async (_, overrides) => {
        await expect(counts(report(overrides))).resolves.toBe(false);
      });
    });

    it("asks nothing for no hashes", async () => {
      await expect(service.findRemovedImages([])).resolves.toEqual(new Map());
      expect(prisma.reportEvidence.findMany).not.toHaveBeenCalled();
    });
  });

  describe("findReportsWithCopiesLeft", () => {
    const removed = (n: number, hash: string) => ({ id: `ev-${n}`, sha256: hash, reportId: `report-${n}` });

    it("names one report of each removed image that still has a READY copy", async () => {
      const other = "cd".repeat(32);
      // Two reports of the first image: its own, and one of a copy removed before.
      prisma.reportEvidence.findMany.mockResolvedValue([
        removed(1, sha256),
        removed(2, sha256),
        removed(3, other),
      ] as never);
      prisma.photo.findMany.mockResolvedValue([{ sha256 }] as never);

      await expect(service.findReportsWithCopiesLeft(now)).resolves.toEqual(["report-1"]);

      expect(prisma.reportEvidence.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            sha256: { not: null },
            report: {
              AND: [
                REMOVED_IMAGE_REPORTS,
                { OR: [{ resolvedAt: { gte: new Date(now.getTime() - 365 * day) } }, { holdUntil: { gt: now } }] },
              ],
            },
          },
        }),
      );
      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { sha256: { in: [sha256, other] }, status: "READY" } }),
      );
    });

    it("finds a cover and a profile picture as well", async () => {
      const other = "cd".repeat(32);
      prisma.reportEvidence.findMany.mockResolvedValue([removed(1, sha256), removed(2, other)] as never);
      prisma.event.findMany.mockResolvedValue([{ coverSha256: sha256 }] as never);
      prisma.userDetails.findMany.mockResolvedValue([{ avatarSha256: other }] as never);

      await expect(service.findReportsWithCopiesLeft(now)).resolves.toEqual(["report-1", "report-2"]);

      // A hash without its image says nothing.
      expect(prisma.event.findMany.mock.calls[0][0]?.where).toEqual({
        coverSha256: { in: [sha256, other] },
        coverS3Key: { not: null },
      });
      expect(prisma.userDetails.findMany.mock.calls[0][0]?.where).toEqual({
        avatarSha256: { in: [sha256, other] },
        avatarS3Key: { not: null },
      });
    });

    it("reads on past the first page of removed images", async () => {
      const last = "cd".repeat(32);
      const page = Array.from({ length: 500 }, (_, index) => removed(index, sha256));
      prisma.reportEvidence.findMany
        .mockResolvedValueOnce(page as never)
        .mockResolvedValueOnce([removed(500, last)] as never);
      prisma.photo.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ sha256: last }] as never);

      await expect(service.findReportsWithCopiesLeft(now)).resolves.toEqual(["report-500"]);

      expect(prisma.reportEvidence.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: { gt: "ev-499" } }) as unknown }),
      );
    });

    it("finds nothing when no image was removed", async () => {
      prisma.reportEvidence.findMany.mockResolvedValue([]);

      await expect(service.findReportsWithCopiesLeft(now)).resolves.toEqual([]);

      expect(prisma.photo.findMany).not.toHaveBeenCalled();
    });
  });

  describe("removeCopies", () => {
    it("looks only at actioned intimate-image reports and images the platform removed for child safety", async () => {
      prisma.report.findMany.mockResolvedValue([]);

      await expect(service.removeCopies([reportId], now)).resolves.toEqual([]);

      expect(prisma.report.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { id: { in: [reportId] } },
              {
                status: "ACTIONED",
                OR: [
                  { reason: "NON_CONSENSUAL_INTIMATE_IMAGE" },
                  {
                    reason: "CHILD_SAFETY",
                    closedByRole: "PLATFORM",
                    OR: [{ closedReason: "PHOTO_REMOVED" }, { closedReason: "MEMBER_REMOVED", targetType: "PHOTO" }],
                  },
                ],
              },
            ],
          },
        }),
      );
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
    });

    it("is the same rule as REMOVED_IMAGE_REPORTS", async () => {
      prisma.report.findMany.mockResolvedValue([]);

      await service.removeCopies([reportId], now);

      expect(prisma.report.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { AND: [{ id: { in: [reportId] } }, REMOVED_IMAGE_REPORTS] } }),
      );
    });

    it("removes every READY photo with the same hash, each under a linked report with evidence", async () => {
      prisma.report.findMany.mockResolvedValue([removedImage()] as never);
      prisma.photo.findMany.mockResolvedValueOnce([copy(1), copy(2)] as never);
      prisma.report.updateManyAndReturn.mockResolvedValue([{ id: "open-on-copy-1" }] as never);

      const closed = await service.removeCopies([reportId], now);

      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { sha256, status: "READY" }, take: IDENTICAL_COPIES_CHUNK_SIZE }),
      );
      // A linked report per copy, already actioned by the moderator who removed the image.
      expect(prisma.report.create).toHaveBeenCalledTimes(2);
      expect(prisma.report.create).toHaveBeenCalledWith({
        data: {
          eventId: "event-1",
          eventTitle: "Roll 1",
          reporterId: null,
          targetType: "PHOTO",
          photoId: copy(1).id,
          reportedUserId: "uploader-1",
          reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
          queue: "PLATFORM",
          escalationReasons: ["INTIMATE_IMAGE"],
          escalatedAt: now,
          status: "ACTIONED",
          closedReason: "PHOTO_REMOVED",
          holdUntil: null,
          holdReason: null,
          closedByRole: "PLATFORM",
          resolvedByStaffId: moderatorId,
          resolvedAt: now,
        },
        select: { id: true },
      });
      expect(evidence.writeSnapshot).toHaveBeenCalledWith(prisma, `linked-${copy(1).id}`, {
        objectS3Key: copy(1).s3Key,
        contentType: "image/jpeg",
        sizeBytes: 2048,
        subjectUserId: "uploader-1",
      });
      expect(prisma.reportEvidence.update).toHaveBeenCalledWith({
        where: { reportId: `linked-${copy(1).id}` },
        data: { sha256 },
      });
      // The copies' own OPEN reports close as the platform's verdict, then the rows go at once.
      expect(prisma.report.updateManyAndReturn).toHaveBeenCalledWith({
        where: { photoId: { in: [copy(1).id, copy(2).id] }, status: "OPEN", reason: { not: "CHILD_SAFETY" } },
        data: {
          status: "ACTIONED",
          closedReason: "PHOTO_REMOVED",
          closedByRole: "PLATFORM",
          resolvedByStaffId: moderatorId,
          resolvedAt: now,
        },
        select: { id: true },
      });
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [copy(1).id, copy(2).id] } } });
      // Objects after the rows, through the evidence copy.
      expect(evidence.preserveBeforeDelete).toHaveBeenCalledWith([copy(1).s3Key, copy(2).s3Key]);
      expect(evidence.preserveBeforeDelete.mock.invocationCallOrder[0]).toBeGreaterThan(
        prisma.photo.deleteMany.mock.invocationCallOrder[0],
      );
      expect(s3Service.deleteObjects).toHaveBeenCalledWith([
        copy(1).s3Key,
        `derived/${copy(1).s3Key}/thumb.webp`,
        `derived/${copy(1).s3Key}/large.jpg`,
        copy(2).s3Key,
        `derived/${copy(2).s3Key}/thumb.webp`,
        `derived/${copy(2).s3Key}/large.jpg`,
      ]);
      expect(closed).toEqual([`linked-${copy(1).id}`, `linked-${copy(2).id}`, "open-on-copy-1"]);
      // A count only: no photo ids, no hash.
      expect(logger.info).toHaveBeenCalledWith(
        {
          event: "report.identical_copies_removed",
          reportId,
          reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
          count: 2,
          covers: 0,
          avatars: 0,
          audit: true,
        },
        expect.any(String),
      );
      // An intimate image's copies don't page one by one: the original already did.
      expect(logger.warn).not.toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.escalated" }),
        expect.any(String),
      );
    });

    it("works through many copies a chunk at a time", async () => {
      prisma.report.findMany.mockResolvedValue([removedImage()] as never);
      const full = Array.from({ length: IDENTICAL_COPIES_CHUNK_SIZE }, (_, index) => copy(index));
      prisma.photo.findMany.mockResolvedValueOnce(full as never).mockResolvedValueOnce([copy(1000)] as never);

      await service.removeCopies([reportId], now);

      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(prisma.photo.findMany).toHaveBeenCalledTimes(2);
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ count: IDENTICAL_COPIES_CHUNK_SIZE + 1 }),
        expect.any(String),
      );
    });

    it("leaves alone a copy that another removal deleted first, and goes on with the rest", async () => {
      prisma.report.findMany.mockResolvedValue([removedImage()] as never);
      prisma.photo.findMany.mockResolvedValueOnce([copy(1), copy(2)] as never);
      locksAllBut(copy(1).id);

      await expect(service.removeCopies([reportId], now)).resolves.toEqual([`linked-${copy(2).id}`]);

      expect(prisma.report.create).toHaveBeenCalledTimes(1);
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [copy(2).id] } } });
      expect(evidence.preserveBeforeDelete).toHaveBeenCalledWith([copy(2).s3Key]);
      expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ count: 1 }), expect.any(String));
    });

    it("writes nothing when another removal deleted every copy first", async () => {
      prisma.report.findMany.mockResolvedValue([removedImage()] as never);
      prisma.photo.findMany.mockResolvedValueOnce([copy(1)] as never);
      locksAllBut(copy(1).id);

      await expect(service.removeCopies([reportId], now)).resolves.toEqual([]);

      expect(prisma.report.create).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      expect(evidence.preserveBeforeDelete).not.toHaveBeenCalled();
    });

    it("holds the copies of a held image", async () => {
      const holdUntil = new Date("2027-06-01T00:00:00.000Z");
      prisma.report.findMany.mockResolvedValue([removedImage({ holdUntil, holdReason: "LAW_ENFORCEMENT" })] as never);
      prisma.photo.findMany.mockResolvedValueOnce([copy(1)] as never);

      await service.removeCopies([reportId], now);

      expect(prisma.report.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ holdUntil, holdReason: "LAW_ENFORCEMENT" }) as unknown,
        }),
      );
    });

    describe("that are covers and profile pictures", () => {
      const coverKey = "event-covers/event-9/upload-9";
      const avatarKey = "avatars/user-9/upload-9";
      const aCover = { id: "event-9", title: "Roll 9", coverS3Key: coverKey, coverUpdatedById: "organizer-9" };
      const anAvatar = { userId: "user-9", avatarS3Key: avatarKey };
      const createdReports = () => prisma.report.create.mock.calls.map(([args]) => args.data);

      beforeEach(() => {
        prisma.report.create.mockImplementation(
          (args) => Promise.resolve({ id: `linked-${args.data.targetType}` }) as never,
        );
        prisma.report.findMany.mockResolvedValue([removedImage()] as never);
      });

      it("takes an identical cover off its event, under a report about that event", async () => {
        prisma.event.findMany.mockResolvedValue([aCover] as never);
        prisma.report.updateManyAndReturn.mockResolvedValue([{ id: "open-on-cover" }] as never);

        await expect(service.removeCopies([reportId], now)).resolves.toEqual(["linked-EVENT", "open-on-cover"]);

        // Only the very image that was matched: a newer cover stays.
        expect(prisma.event.updateMany).toHaveBeenCalledWith({
          where: { id: "event-9", coverS3Key: coverKey, coverSha256: sha256 },
          data: { coverS3Key: null, coverSha256: null, coverUpdatedById: null },
        });
        expect(createdReports()).toEqual([
          expect.objectContaining({
            eventId: "event-9",
            eventTitle: "Roll 9",
            targetType: "EVENT",
            reportedUserId: null,
            status: "ACTIONED",
            closedReason: "PHOTO_REMOVED",
            resolvedByStaffId: moderatorId,
          }),
        ]);
        expect(evidence.writeSnapshot).toHaveBeenCalledWith(prisma, "linked-EVENT", {
          objectS3Key: coverKey,
          subjectUserId: "organizer-9",
        });
        // The intimate-image reports on this cover, and no other report about the event.
        expect(prisma.report.updateManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              eventId: "event-9",
              targetType: "EVENT",
              status: "OPEN",
              reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
              evidence: { is: { objectS3Key: coverKey } },
            },
          }),
        );
        expect(evidence.preserveBeforeDelete).toHaveBeenCalledWith([coverKey]);
        expect(s3Service.deleteObjects).toHaveBeenCalledWith([coverKey]);
      });

      it("takes an identical profile picture off its profile, under a report about that person", async () => {
        prisma.userDetails.findMany.mockResolvedValue([anAvatar] as never);

        await expect(service.removeCopies([reportId], now)).resolves.toEqual(["linked-MEMBER"]);

        expect(prisma.userDetails.updateMany).toHaveBeenCalledWith({
          where: { userId: "user-9", avatarS3Key: avatarKey, avatarSha256: sha256 },
          data: { avatarS3Key: null, avatarSha256: null },
        });
        expect(createdReports()).toEqual([
          expect.objectContaining({
            eventId: null,
            eventTitle: "Profile picture",
            targetType: "MEMBER",
            reportedUserId: "user-9",
            status: "ACTIONED",
            closedReason: "PHOTO_REMOVED",
          }),
        ]);
        expect(evidence.writeSnapshot).toHaveBeenCalledWith(prisma, "linked-MEMBER", {
          objectS3Key: avatarKey,
          subjectUserId: "user-9",
        });
        expect(evidence.preserveBeforeDelete).toHaveBeenCalledWith([avatarKey]);
        expect(s3Service.deleteObjects).toHaveBeenCalledWith([avatarKey]);
      });

      describe("when the saved hash may be of an earlier image", () => {
        beforeEach(() => {
          prisma.report.findMany.mockResolvedValue([removedImage({ reason: "CHILD_SAFETY" })] as never);
          prisma.event.findMany.mockResolvedValue([aCover] as never);
          prisma.userDetails.findMany.mockResolvedValue([anAvatar] as never);
        });

        const expectNothingRemoved = () => {
          expect(prisma.event.updateMany).not.toHaveBeenCalled();
          expect(prisma.userDetails.updateMany).not.toHaveBeenCalled();
          expect(prisma.report.create).not.toHaveBeenCalled();
          expect(s3Service.deleteObjects).not.toHaveBeenCalled();
          expect(logger.warn).not.toHaveBeenCalled();
        };

        it("keeps an image whose file has another hash, and saves that one for the same key only", async () => {
          const own = "ef".repeat(32);
          s3Service.sha256OfObject.mockResolvedValue(own);

          await expect(service.removeCopies([reportId], now)).resolves.toEqual([]);

          expectNothingRemoved();
          const writes = prisma.$executeRaw.mock.calls.map(([sql, ...values]) => [
            (sql as TemplateStringsArray).join("?").replace(/\s+/g, " ").trim(),
            values,
          ]);
          expect(writes).toEqual([
            [
              'UPDATE "Event" SET "coverSha256" = ? WHERE "id" = ?::uuid AND "coverS3Key" = ? AND "coverSha256" = ?',
              [own, "event-9", coverKey, sha256],
            ],
            [
              'UPDATE "UserDetails" SET "avatarSha256" = ? WHERE "userId" = ?::uuid AND "avatarS3Key" = ? AND "avatarSha256" = ?',
              [own, "user-9", avatarKey, sha256],
            ],
          ]);
        });

        it("keeps an image whose file can't be read, and says whose it is", async () => {
          s3Service.sha256OfObject.mockRejectedValue(new Error("s3 down"));

          await expect(service.removeCopies([reportId], now)).resolves.toEqual([]);

          expectNothingRemoved();
          expect(prisma.$executeRaw).not.toHaveBeenCalled();
          const failed = { event: "report.identical_copies.check_failed", reportId };
          expect(logger.error.mock.calls.map(([fields]) => fields as unknown)).toEqual([
            expect.objectContaining({ ...failed, eventId: "event-9" }),
            expect.objectContaining({ ...failed, userId: "user-9" }),
          ]);
        });
      });

      it("writes nothing about an image that was replaced meanwhile", async () => {
        prisma.event.findMany.mockResolvedValue([aCover] as never);
        prisma.userDetails.findMany.mockResolvedValue([anAvatar] as never);
        prisma.event.updateMany.mockResolvedValue({ count: 0 });
        prisma.userDetails.updateMany.mockResolvedValue({ count: 0 });

        await expect(service.removeCopies([reportId], now)).resolves.toEqual([]);

        expect(prisma.report.create).not.toHaveBeenCalled();
        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      });

      it("holds and pages for each one of a child-safety image, and leaves the event's own reports open", async () => {
        prisma.report.findMany.mockResolvedValue([removedImage({ reason: "CHILD_SAFETY" })] as never);
        prisma.event.findMany.mockResolvedValue([aCover] as never);
        prisma.userDetails.findMany.mockResolvedValue([anAvatar] as never);

        await expect(service.removeCopies([reportId], now)).resolves.toEqual(["linked-EVENT", "linked-MEMBER"]);

        const held = { holdUntil: new Date(now.getTime() + 365 * day), holdReason: "CHILD_SAFETY" };
        expect(createdReports()).toEqual([expect.objectContaining(held), expect.objectContaining(held)]);
        expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
        const pages = logger.warn.mock.calls.map(([fields]) => fields as Record<string, unknown>);
        expect(pages).toEqual([
          expect.objectContaining({ event: "report.escalated", reportId: "linked-EVENT", severity: "page" }),
          expect.objectContaining({ event: "report.escalated", reportId: "linked-MEMBER", severity: "page" }),
        ]);
      });
    });

    describe("of a child-safety image", () => {
      const childSafety = (overrides: Record<string, unknown> = {}) =>
        removedImage({
          reason: "CHILD_SAFETY",
          // Held a year from filing, which was a while before the removal.
          holdUntil: new Date(now.getTime() + 300 * day),
          holdReason: "CHILD_SAFETY",
          ...overrides,
        });

      it("removes each copy under a child-safety report, held a year from its own removal", async () => {
        prisma.report.findMany.mockResolvedValue([childSafety()] as never);
        prisma.photo.findMany.mockResolvedValueOnce([copy(1)] as never);

        const closed = await service.removeCopies([reportId], now);

        expect(prisma.report.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            photoId: copy(1).id,
            reportedUserId: "uploader-1",
            reason: "CHILD_SAFETY",
            queue: "PLATFORM",
            escalationReasons: ["CHILD_SAFETY"],
            status: "ACTIONED",
            closedReason: "PHOTO_REMOVED",
            closedByRole: "PLATFORM",
            resolvedByStaffId: moderatorId,
            holdUntil: new Date(now.getTime() + 365 * day),
            holdReason: "CHILD_SAFETY",
          }) as unknown,
          select: { id: true },
        });
        // Its evidence: a snapshot naming the uploader, the hash, and the object copied before the delete.
        expect(evidence.writeSnapshot).toHaveBeenCalledWith(
          prisma,
          `linked-${copy(1).id}`,
          expect.objectContaining({ objectS3Key: copy(1).s3Key, subjectUserId: "uploader-1" }),
        );
        expect(prisma.reportEvidence.update).toHaveBeenCalledWith({
          where: { reportId: `linked-${copy(1).id}` },
          data: { sha256 },
        });
        expect(evidence.preserveBeforeDelete).toHaveBeenCalledWith([copy(1).s3Key]);
        expect(closed).toEqual([`linked-${copy(1).id}`]);
      });

      it("keeps a longer hold on the removed image", async () => {
        const holdUntil = new Date(now.getTime() + 700 * day);
        prisma.report.findMany.mockResolvedValue([childSafety({ holdUntil, holdReason: "LAW_ENFORCEMENT" })] as never);
        prisma.photo.findMany.mockResolvedValueOnce([copy(1)] as never);

        await service.removeCopies([reportId], now);

        expect(prisma.report.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ holdUntil, holdReason: "LAW_ENFORCEMENT" }) as unknown,
          }),
        );
      });

      it("holds the copies even when the removed image's hold was released", async () => {
        prisma.report.findMany.mockResolvedValue([childSafety({ holdUntil: null, holdReason: null })] as never);
        prisma.photo.findMany.mockResolvedValueOnce([copy(1)] as never);

        await service.removeCopies([reportId], now);

        expect(prisma.report.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              holdUntil: new Date(now.getTime() + 365 * day),
              holdReason: "CHILD_SAFETY",
            }) as unknown,
          }),
        );
      });

      it("pages once per copy, naming the report and never a person", async () => {
        prisma.report.findMany.mockResolvedValue([childSafety()] as never);
        prisma.photo.findMany.mockResolvedValueOnce([copy(1), copy(2)] as never);

        await service.removeCopies([reportId], now);

        const pages = logger.warn.mock.calls.filter(
          ([fields]) => (fields as { event: string }).event === "report.escalated",
        );
        expect(pages.map(([fields]) => fields as unknown)).toEqual([
          {
            event: "report.escalated",
            reportId: `linked-${copy(1).id}`,
            eventId: "event-1",
            reason: "CHILD_SAFETY",
            queue: "PLATFORM",
            escalationReasons: ["child_safety"],
            severity: "page",
          },
          {
            event: "report.escalated",
            reportId: `linked-${copy(2).id}`,
            eventId: "event-2",
            reason: "CHILD_SAFETY",
            queue: "PLATFORM",
            escalationReasons: ["child_safety"],
            severity: "page",
          },
        ]);
        // Only after the rows are gone.
        expect(logger.warn.mock.invocationCallOrder[0]).toBeGreaterThan(
          prisma.photo.deleteMany.mock.invocationCallOrder[0],
        );
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ event: "report.identical_copies_removed", reason: "CHILD_SAFETY", count: 2 }),
          expect.any(String),
        );
      });

      it("pages nothing when there are no copies", async () => {
        prisma.report.findMany.mockResolvedValue([childSafety()] as never);
        prisma.photo.findMany.mockResolvedValueOnce([]);

        await service.removeCopies([reportId], now);

        expect(logger.warn).not.toHaveBeenCalled();
      });
    });

    it("logs a count of zero when there are no copies", async () => {
      prisma.report.findMany.mockResolvedValue([removedImage()] as never);
      prisma.photo.findMany.mockResolvedValueOnce([]);

      await expect(service.removeCopies([reportId], now)).resolves.toEqual([]);

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ count: 0 }), expect.any(String));
    });

    it("hashes the kept original when the evidence copy failed, and records the hash", async () => {
      prisma.report.findMany.mockResolvedValue([
        removedImage({ evidence: { id: "ev-1", sha256: null, objectS3Key: "photos/u/e/p" } }),
      ] as never);
      prisma.photo.findMany.mockResolvedValueOnce([]);

      await service.removeCopies([reportId], now);

      expect(s3Service.sha256OfObject).toHaveBeenCalledWith("photos/u/e/p", { timeoutMs: PHOTO_HASH_TIMEOUT_MS });
      expect(prisma.reportEvidence.update).toHaveBeenCalledWith({ where: { id: "ev-1" }, data: { sha256 } });
      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { sha256, status: "READY" } }),
      );
    });

    it("hashes the evidence copy when there is one, since the original may be gone", async () => {
      prisma.report.findMany.mockResolvedValue([
        removedImage({
          evidence: { id: "ev-1", sha256: null, evidenceS3Key: "evidence/r/photos/u/e/p", objectS3Key: "photos/u/e/p" },
        }),
      ] as never);
      prisma.photo.findMany.mockResolvedValueOnce([]);

      await service.removeCopies([reportId], now);

      expect(s3Service.sha256OfObject).toHaveBeenCalledWith("evidence/r/photos/u/e/p", {
        timeoutMs: PHOTO_HASH_TIMEOUT_MS,
      });
    });

    it("removes nothing when the hash is unknown, and says so", async () => {
      prisma.report.findMany.mockResolvedValue([
        removedImage({ evidence: { id: "ev-1", sha256: null, objectS3Key: "photos/u/e/p" } }),
        removedImage({ id: "other", evidence: null }),
      ] as never);
      s3Service.sha256OfObject.mockRejectedValue(new Error("gone"));

      await expect(service.removeCopies([reportId, "other"], now)).resolves.toEqual([]);

      expect(prisma.photo.findMany).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.identical_copies.hash_failed", reportId }),
        expect.any(String),
      );
    });

    it("keeps going when the objects can't be deleted: the rows are already gone", async () => {
      prisma.report.findMany.mockResolvedValue([removedImage()] as never);
      prisma.photo.findMany.mockResolvedValueOnce([copy(1)] as never);
      s3Service.deleteObjects.mockRejectedValue(new Error("s3 down"));

      await expect(service.removeCopies([reportId], now)).resolves.toEqual([`linked-${copy(1).id}`]);

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.identical_copies.objects_retained", reportId }),
        expect.any(String),
      );
    });

    it("never deletes a copy whose evidence copy failed", async () => {
      prisma.report.findMany.mockResolvedValue([removedImage()] as never);
      prisma.photo.findMany.mockResolvedValueOnce([copy(1)] as never);
      evidence.preserveBeforeDelete.mockResolvedValue({ deletable: [], retained: [copy(1).s3Key] });

      await service.removeCopies([reportId], now);

      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });
  });
});
