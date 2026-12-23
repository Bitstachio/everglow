import { NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient, ReportTargetType } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { PrismaService } from "src/prisma/prisma.service";
import { recordNotFound } from "src/prisma/testing/prisma-errors";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { hashProviderSub } from "src/users/deleted-provider-sub";
import { EvidenceService } from "../evidence/evidence.service";
import { buildEvidenceServiceMock, EvidenceServiceMock } from "../evidence/testing/evidence-service.mock";
import { PlatformEnforcementService } from "./platform-enforcement.service";

describe("PlatformEnforcementService", () => {
  const eventId = "66666666-6666-6666-6666-666666666666";
  const userId = "44444444-4444-4444-4444-444444444444";
  const moderatorId = "99999999-9999-9999-9999-999999999999";

  /** An event with its gallery open and someone in it, so no decision deletes anything. */
  const event = (overrides: Record<string, unknown> = {}) => ({
    id: eventId,
    suspendedAt: null,
    underReviewAt: null,
    coverS3Key: null,
    galleryOpensAt: new Date("2026-01-01T00:00:00.000Z"),
    galleryClosesAt: null,
    galleryClosedAt: null,
    deactivatedAt: null,
    timezone: "UTC",
    _count: { eventAccesses: 1 },
    ...overrides,
  });
  const loss = { photos: 0, event: false };
  const shown = { suspendedAt: null, underReviewAt: null, loss, newestEventReportAt: null };

  let prisma: DeepMockProxy<PrismaClient>;
  let s3Service: { deleteObject: jest.Mock };
  let evidence: EvidenceServiceMock;
  let purge: { purgeObjects: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let service: PlatformEnforcementService;

  const closure = (status: string, closedReason: string) => ({
    status,
    closedReason,
    closedByRole: "PLATFORM",
    resolvedById: moderatorId,
    resolvedAt: expect.any(Date) as unknown,
  });

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    // Nobody is a moderator, so no report is kept for a verdict of its own.
    prisma.user.findMany.mockResolvedValue([]);
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    prisma.report.updateMany.mockResolvedValue({ count: 2 });
    prisma.report.findMany.mockResolvedValue([]);
    prisma.eventAccess.findMany.mockResolvedValue([]);
    prisma.reportEvidence.findMany.mockResolvedValue([]);
    prisma.reportFormerOrganizer.findMany.mockResolvedValue([]);
    prisma.event.findUnique.mockResolvedValue(event() as never);
    prisma.event.update.mockResolvedValue({} as never);
    s3Service = { deleteObject: jest.fn().mockResolvedValue(undefined) };
    evidence = buildEvidenceServiceMock();
    purge = { purgeObjects: jest.fn().mockResolvedValue({ requested: 0, deleted: 0, failed: 0, retained: 0 }) };
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    service = new PlatformEnforcementService(
      prisma as unknown as PrismaService,
      s3Service as unknown as S3Service,
      evidence as unknown as EvidenceService,
      purge as unknown as PhotoPurgeService,
      logger as unknown as PinoLogger,
    );
  });

  // An intimate-image report on the cover stays OPEN for its own verdict.
  const settledWithTheEvent = {
    eventId,
    targetType: "EVENT",
    status: "OPEN",
    reason: { notIn: ["CHILD_SAFETY", "NON_CONSENSUAL_INTIMATE_IMAGE"] },
  };

  describe("suspendEvent", () => {
    it("suspends the event and closes its reports about the event itself as EVENT_SUSPENDED", async () => {
      await service.suspendEvent(eventId, moderatorId);

      expect(prisma.event.update).toHaveBeenCalledWith({
        where: { id: eventId },
        data: { suspendedAt: expect.any(Date) as unknown },
      });
      expect(prisma.report.updateMany).toHaveBeenCalledWith({
        where: settledWithTheEvent,
        data: closure("ACTIONED", "EVENT_SUSPENDED"),
      });
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "event.suspended", eventId, moderatorId, closedReports: 2, audit: true }),
        expect.any(String),
      );
    });

    it("is idempotent for an event already suspended", async () => {
      prisma.event.findUnique.mockResolvedValue({ id: eventId, suspendedAt: new Date(), coverS3Key: null } as never);

      await service.suspendEvent(eventId, moderatorId);

      expect(prisma.event.update).not.toHaveBeenCalled();
    });

    it("answers 404 for an event that doesn't exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      await expect(service.suspendEvent(eventId, moderatorId)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("decides nothing about the images: no evidence is discarded and no identical copy removed", async () => {
      await service.suspendEvent(eventId, moderatorId);

      expect(evidence.discardImages).not.toHaveBeenCalled();
    });
  });

  it("restores an event: lifts the suspension and the review, and dismisses its event reports", async () => {
    prisma.$queryRaw.mockResolvedValue([{ underReviewAt: new Date() }]);
    const suspendedAt = new Date();
    prisma.event.findUnique.mockResolvedValue(event({ suspendedAt }) as never);

    await service.restoreEvent(eventId, moderatorId, { ...shown, suspendedAt });

    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: eventId },
      data: { suspendedAt: null },
    });
    expect(prisma.report.updateMany).toHaveBeenCalledWith({
      where: settledWithTheEvent,
      data: closure("DISMISSED", "DISMISSED"),
    });
    expect(prisma.event.update).toHaveBeenCalledWith({ where: { id: eventId }, data: { underReviewAt: null } });
  });

  it("edits only the fields it is given", async () => {
    await service.editEvent(eventId, moderatorId, { description: null });

    expect(prisma.event.update).toHaveBeenCalledWith({ where: { id: eventId }, data: { description: null } });
  });

  describe("removeCover", () => {
    const coverS3Key = `event-covers/${eventId}/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa`;

    beforeEach(() => {
      prisma.event.updateMany.mockResolvedValue({ count: 1 });
    });

    it("copies the cover to evidence first, then clears the column, and deletes the object last", async () => {
      prisma.event.findUnique.mockResolvedValue({ id: eventId, suspendedAt: null, coverS3Key } as never);

      await service.removeCover(eventId, moderatorId);

      expect(evidence.preserveBeforeDelete).toHaveBeenCalledWith([coverS3Key]);
      expect(s3Service.deleteObject).toHaveBeenCalledWith(coverS3Key);
      expect(prisma.event.updateMany).toHaveBeenCalledWith({
        where: { id: eventId, coverS3Key },
        data: { coverS3Key: null, coverUpdatedById: null },
      });
      const [copied, cleared, recorded, deleted] = [
        evidence.preserveBeforeDelete,
        prisma.event.updateMany,
        prisma.adminAuditEntry.create,
        s3Service.deleteObject,
      ].map((step) => (step as unknown as jest.Mock).mock.invocationCallOrder[0]);
      expect([copied, cleared, recorded, deleted]).toEqual([copied, cleared, recorded, deleted].sort((a, b) => a - b));
    });

    it("leaves the object to the orphan reconciler when S3 fails after the cover was removed", async () => {
      prisma.event.findUnique.mockResolvedValue({ id: eventId, suspendedAt: null, coverS3Key } as never);
      s3Service.deleteObject.mockRejectedValueOnce(new Error("s3 down"));

      await service.removeCover(eventId, moderatorId);

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "event.cover_object_retained", eventId }),
        expect.any(String),
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "event.cover.removed_by_platform", eventId, moderatorId }),
        expect.any(String),
      );
    });

    it("records and logs nothing when an organizer changed the cover meanwhile", async () => {
      prisma.event.findUnique.mockResolvedValue({ id: eventId, suspendedAt: null, coverS3Key } as never);
      prisma.event.updateMany.mockResolvedValue({ count: 0 });

      await service.removeCover(eventId, moderatorId);

      expect(prisma.adminAuditEntry.create).not.toHaveBeenCalled();
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("keeps the object when its evidence copy fails, and clears the column all the same", async () => {
      prisma.event.findUnique.mockResolvedValue({ id: eventId, suspendedAt: null, coverS3Key } as never);
      evidence.preserveBeforeDelete.mockResolvedValue({ deletable: [], retained: [coverS3Key] });

      await service.removeCover(eventId, moderatorId);

      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(prisma.event.updateMany).toHaveBeenCalled();
    });

    it("does nothing for an event with no cover", async () => {
      await service.removeCover(eventId, moderatorId);

      expect(evidence.preserveBeforeDelete).not.toHaveBeenCalled();
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(prisma.event.updateMany).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });
  });

  it("deletes an event whatever its state, closing its OPEN reports first, then purges its objects", async () => {
    prisma.photo.findMany.mockResolvedValue([{ s3Key: "photos/a" }] as never);
    prisma.event.delete.mockResolvedValue({ coverS3Key: "event-covers/c" } as never);
    prisma.report.updateManyAndReturn.mockResolvedValue([{ id: "r-1" }] as never);

    await service.deleteEvent(eventId, moderatorId);

    expect(prisma.report.updateManyAndReturn).toHaveBeenCalledWith({
      where: { eventId, status: "OPEN", reason: { not: "CHILD_SAFETY" } },
      data: closure("ACTIONED", "EVENT_DELETED"),
      select: { id: true },
    });
    // Intimate images among them lose their evidence copy, after the purge made it.
    expect(evidence.discardImages).toHaveBeenCalledWith(["r-1"]);
    expect(purge.purgeObjects.mock.invocationCallOrder[0]).toBeLessThan(
      evidence.discardImages.mock.invocationCallOrder[0],
    );
    expect(prisma.report.updateManyAndReturn.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.event.delete.mock.invocationCallOrder[0],
    );
    expect(purge.purgeObjects).toHaveBeenCalledWith(["photos/a", "event-covers/c"], {
      event: "event.photos.purged",
      eventId,
      moderatorId,
    });
  });

  it("keeps the delete when discarding the evidence copies fails, logging the failure", async () => {
    prisma.photo.findMany.mockResolvedValue([]);
    prisma.event.delete.mockResolvedValue({ coverS3Key: null } as never);
    prisma.report.updateManyAndReturn.mockResolvedValue([{ id: "r-ncii" }] as never);
    evidence.discardImages.mockRejectedValueOnce(new Error("database down"));

    await expect(service.deleteEvent(eventId, moderatorId)).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "report.evidence.copy_failed", eventId, reportIds: ["r-ncii"] }),
      expect.any(String),
    );
  });

  it("answers 404, not 500, when the event is deleted between the lookup and the delete", async () => {
    prisma.report.updateManyAndReturn.mockResolvedValue([]);
    prisma.photo.findMany.mockResolvedValue([]);
    prisma.event.delete.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Record to delete does not exist", {
        code: "P2025",
        clientVersion: "7.8.0",
      }),
    );

    await expect(service.deleteEvent(eventId, moderatorId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    ["suspend", () => service.suspendEvent(eventId, moderatorId)],
    ["edit", () => service.editEvent(eventId, moderatorId, { title: "New title" })],
  ])("answers 404, not 500, when the event is deleted between the lookup and the %s", async (_name, act) => {
    prisma.event.update.mockRejectedValue(recordNotFound());

    await expect(act()).rejects.toBeInstanceOf(NotFoundException);
  });

  describe("a moderator's own case", () => {
    const anotherModeratorId = "88888888-8888-8888-8888-888888888888";
    const ownReport = { reporterId: moderatorId, reportedUserId: null };

    beforeEach(() => {
      prisma.event.findUnique.mockResolvedValue(event({ coverS3Key: "covers/c" }) as never);
      prisma.user.findUnique.mockResolvedValue({ suspendedAt: null, platformRole: null } as never);
      prisma.user.findMany.mockResolvedValue([{ id: moderatorId }, { id: anotherModeratorId }] as never);
      prisma.report.findMany.mockResolvedValue([ownReport] as never);
      // None had to move to the platform.
      prisma.$queryRaw.mockResolvedValue([]);
      prisma.report.updateManyAndReturn.mockResolvedValue([]);
      prisma.photo.findMany.mockResolvedValue([]);
      prisma.event.delete.mockResolvedValue({ coverS3Key: null } as never);
      prisma.event.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.update.mockResolvedValue({} as never);
    });

    const actions: [string, string, () => Promise<void>][] = [
      ["suspending the event", "event.suspended", () => service.suspendEvent(eventId, moderatorId)],
      ["restoring the event", "event.restored", () => service.restoreEvent(eventId, moderatorId, shown)],
      [
        "editing the event",
        "event.edited_by_platform",
        () => service.editEvent(eventId, moderatorId, { title: "New" }),
      ],
      ["removing its cover", "event.cover.removed_by_platform", () => service.removeCover(eventId, moderatorId)],
      ["deleting the event", "event.deleted_by_platform", () => service.deleteEvent(eventId, moderatorId)],
      ["suspending the account", "user.suspended", () => service.suspendUser(userId, moderatorId)],
    ];

    it.each(actions)("leaves %s to another moderator, changing nothing", async (_action, _event, act) => {
      await expect(act()).rejects.toMatchObject({ response: { code: "CANNOT_DECIDE_OWN_CASE" } });

      expect(prisma.event.update).not.toHaveBeenCalled();
      expect(prisma.event.updateMany).not.toHaveBeenCalled();
      expect(prisma.event.delete).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.report.updateMany).not.toHaveBeenCalled();
      expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
      expect(evidence.preserveBeforeDelete).not.toHaveBeenCalled();
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
    });

    it.each(actions)("allows %s when nobody else can, and logs whose case it was", async (_action, event, act) => {
      prisma.user.findMany.mockResolvedValue([{ id: moderatorId }] as never);

      await act();

      expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ event, ownCase: true }), expect.any(String));
    });

    it.each(actions)(
      "logs %s as nobody's own case for a moderator who isn't part of it",
      async (_action, event, act) => {
        prisma.report.findMany.mockResolvedValue([{ reporterId: anotherModeratorId, reportedUserId: userId }] as never);

        await act();

        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ event, ownCase: false }),
          expect.any(String),
        );
        // It isn't asked who else could decide.
        expect(prisma.user.findMany).not.toHaveBeenCalledWith(
          expect.objectContaining({ where: expect.objectContaining({ suspendedAt: null }) as unknown }),
        );
      },
    );

    it("counts an event the moderator organized while there was a report about it", async () => {
      const aboutEvent = { id: "a-report", targetType: ReportTargetType.EVENT, eventId, reporterId: null };
      prisma.report.findMany.mockResolvedValue([aboutEvent] as never);
      prisma.reportFormerOrganizer.findMany.mockResolvedValue([{ reportId: "a-report", userId: moderatorId }]);

      await expect(service.restoreEvent(eventId, moderatorId, shown)).rejects.toMatchObject({
        response: { code: "CANNOT_DECIDE_OWN_CASE" },
      });
      expect(prisma.reportFormerOrganizer.findMany).toHaveBeenCalledWith({
        where: { report: { id: { in: ["a-report"] } } },
        select: { reportId: true, userId: true },
      });
    });

    it("counts an event the moderator organizes as theirs, with no report about it", async () => {
      prisma.report.findMany.mockResolvedValue([]);
      prisma.eventAccess.findMany.mockResolvedValue([{ userId: moderatorId }] as never);

      await expect(service.restoreEvent(eventId, moderatorId, shown)).rejects.toMatchObject({
        response: { code: "CANNOT_DECIDE_OWN_CASE" },
      });
    });
  });

  describe("suspendUser", () => {
    const otherId = "55555555-5555-5555-5555-555555555555";

    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue({ suspendedAt: null } as never);
      // The account's own events, then every organizer of them.
      prisma.eventAccess.findMany.mockImplementation(((args: { where: { userId?: string } }) =>
        Promise.resolve(
          args.where.userId
            ? [{ eventId: "alone" }, { eventId: "shared" }]
            : [
                { eventId: "alone", userId },
                { eventId: "shared", userId },
                { eventId: "shared", userId: otherId },
              ],
        )) as never);
      prisma.user.findMany.mockResolvedValue([{ id: otherId }] as never);
      prisma.event.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.update.mockResolvedValue({} as never);
      prisma.report.findMany.mockResolvedValue([]);
    });

    it("suspends the account, closes its reports and suspends the events it organizes alone", async () => {
      await service.suspendUser(userId, moderatorId);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: { suspendedAt: expect.any(Date) as unknown },
      });
      expect(prisma.report.updateMany).toHaveBeenCalledWith({
        // Member reports only: closing photo reports would show the photos again.
        where: { reportedUserId: userId, targetType: "MEMBER", status: "OPEN", reason: { not: "CHILD_SAFETY" } },
        data: closure("ACTIONED", "ACCOUNT_SUSPENDED"),
      });
      expect(prisma.event.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["alone"] }, suspendedAt: null },
        data: { suspendedAt: expect.any(Date) as unknown },
      });
    });

    // Pins current behavior: suspendEvent closes an event's OPEN event reports as EVENT_SUSPENDED, but an event
    // suspended with its sole organizer's account keeps them OPEN. The docs do not say which is meant; confirm
    // with the product owner before changing either path.
    it("leaves the OPEN event reports of an event suspended with its sole organizer's account", async () => {
      await service.suspendUser(userId, moderatorId);

      expect(prisma.event.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: ["alone"] }, suspendedAt: null } }),
      );
      // The only reports closed are the member reports about the account.
      expect(prisma.report.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.report.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { reportedUserId: userId, targetType: "MEMBER", status: "OPEN", reason: { not: "CHILD_SAFETY" } },
        }),
      );
      expect(prisma.report.updateManyAndReturn).not.toHaveBeenCalled();
    });

    it("is idempotent for an account already suspended", async () => {
      prisma.user.findUnique.mockResolvedValue({ suspendedAt: new Date() } as never);

      await service.suspendUser(userId, moderatorId);

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it("answers 404 for an account that doesn't exist", async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.suspendUser(userId, moderatorId)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("looks nothing up about the account while a report about the moderator waits", async () => {
      prisma.report.findMany.mockResolvedValue([{ id: "about-them", reportedUserId: moderatorId }] as never);

      await expect(service.suspendUser(userId, moderatorId)).rejects.toMatchObject({
        response: { code: "OWN_REPORT_WAITS" },
      });

      // So nothing about it can show, in the answer or in how long it took.
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(JSON.stringify(prisma.report.findMany.mock.calls)).not.toContain(userId);
    });

    it("refuses a moderator suspending themselves, changing nothing", async () => {
      prisma.user.findUnique.mockResolvedValue({ suspendedAt: null, platformRole: "MODERATOR" } as never);

      await expect(service.suspendUser(moderatorId, moderatorId)).rejects.toMatchObject({
        response: { code: "CANNOT_SUSPEND_MODERATOR" },
      });
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.report.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ["moderator", "active", null],
      ["moderator", "already suspended", new Date()],
      ["admin", "active", null],
      ["admin", "already suspended", new Date()],
    ])("refuses suspending another %s whose account is %s", async (role, _label, suspendedAt) => {
      prisma.user.findUnique.mockResolvedValue({ suspendedAt, platformRole: role.toUpperCase() } as never);

      await expect(service.suspendUser(userId, moderatorId)).rejects.toMatchObject({
        response: { code: "CANNOT_SUSPEND_MODERATOR" },
      });
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: userId },
        select: { suspendedAt: true, platformRole: true },
      });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe("unsuspendUser", () => {
    const providerSub = "google-oauth2|1234";

    beforeEach(() => {
      prisma.user.updateMany.mockResolvedValue({ count: 1 });
    });

    it("lifts an account's suspension, leaving its events to be restored one by one", async () => {
      prisma.user.findUnique.mockResolvedValue({ suspendedAt: new Date(), providerSub } as never);

      await service.unsuspendUser(userId, moderatorId);

      expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: userId }, data: { suspendedAt: null } });
      expect(prisma.event.updateMany).not.toHaveBeenCalled();
    });

    it("clears a suspension its identity's tombstone still carries, with the account's", async () => {
      prisma.user.findUnique.mockResolvedValue({ suspendedAt: new Date(), providerSub } as never);

      await service.unsuspendUser(userId, moderatorId);

      expect(prisma.deletedProviderSub.updateMany).toHaveBeenCalledWith({
        where: { providerSubHash: hashProviderSub(providerSub), suspendedAt: { not: null } },
        data: { suspendedAt: null },
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it("is idempotent for an account that isn't suspended", async () => {
      prisma.user.findUnique.mockResolvedValue({ suspendedAt: null, providerSub } as never);

      await service.unsuspendUser(userId, moderatorId);

      expect(prisma.user.updateMany).not.toHaveBeenCalled();
      expect(prisma.deletedProviderSub.updateMany).not.toHaveBeenCalled();
    });

    it("lifts the suspension a deleted account left on its tombstone, so the next sign-in starts unsuspended", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.deletedProviderSub.updateMany.mockResolvedValue({ count: 1 });

      await service.unsuspendUser(userId, moderatorId);

      // One write, no read first: a sign-in or the purge may change the tombstone at any moment.
      expect(prisma.deletedProviderSub.updateMany).toHaveBeenCalledWith({
        where: { formerUserId: userId, suspendedAt: { not: null } },
        data: { suspendedAt: null },
      });
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "user.unsuspended", userId, accountDeleted: true }),
        expect.any(String),
      );
    });

    it("does nothing for a deleted account whose person isn't suspended any more", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.deletedProviderSub.updateMany.mockResolvedValue({ count: 0 });
      prisma.deletedProviderSub.count.mockResolvedValue(1);
      prisma.$queryRaw.mockResolvedValue([]);

      await service.unsuspendUser(userId, moderatorId);

      expect(logger.info).not.toHaveBeenCalled();
    });

    it("lifts a suspension that moved to the person's new account, naming both accounts in the audit log", async () => {
      const successorId = "99999999-9999-4999-8999-999999999999";
      prisma.user.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ suspendedAt: new Date(), providerSub } as never);
      prisma.deletedProviderSub.updateMany.mockResolvedValue({ count: 0 });
      prisma.deletedProviderSub.count.mockResolvedValue(1);
      prisma.$queryRaw.mockResolvedValue([{ id: successorId, carriedOver: true }]);

      await service.unsuspendUser(userId, moderatorId);

      expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: successorId }, data: { suspendedAt: null } });
      expect(logger.info).toHaveBeenCalledWith(
        { event: "user.unsuspended", userId: successorId, moderatorId, formerUserId: userId, audit: true },
        expect.any(String),
      );
    });

    it("answers 404 for an id that is neither an account nor a deleted one", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.deletedProviderSub.updateMany.mockResolvedValue({ count: 0 });
      prisma.deletedProviderSub.count.mockResolvedValue(0);

      await expect(service.unsuspendUser(userId, moderatorId)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
