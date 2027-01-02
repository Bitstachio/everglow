import { Test, TestingModule } from "@nestjs/testing";
import { AccessLevel, AccountDeletionPhotoPolicy, PhotoStatus, PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { PrismaService } from "src/prisma/prisma.service";
import { AccountDeletionOutboxService } from "./account-deletion-outbox.service";
import { AccountDeletionPrepService } from "./account-deletion-prep.service";

describe("AccountDeletionPrepService", () => {
  let service: AccountDeletionPrepService;
  let prisma: DeepMockProxy<PrismaClient>;
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let outbox: { enqueuePurge: jest.Mock; enqueueRekey: jest.Mock };
  /** The keys the last pass queued for the purge, in the transaction. */
  const queued = (call = -1): string[] => {
    const args = outbox.enqueuePurge.mock.calls.at(call) as [unknown, string, string[]] | undefined;
    return args?.[2] ?? [];
  };

  const userId = "11111111-1111-1111-1111-111111111111";
  const soloEventId = "66666666-6666-6666-6666-666666666666";
  const sharedEventId = "77777777-7777-7777-7777-777777777777";
  const coOrganizedEventId = "88888888-8888-8888-8888-888888888888";

  const emptySummary = {
    eventsDeleted: 0,
    eventsHandedOver: 0,
    eventsSuspended: 0,
    eventsKeptForModeration: 0,
    photosKept: 0,
    photosDeleted: 0,
    reportsClosed: 0,
    memberReportsClosed: 0,
    reportsEscalated: 0,
    uploadsDiscarded: 0,
    avatarQueued: false,
  };

  beforeEach(async () => {
    prisma = mockDeep<PrismaClient>();
    // Nobody is a moderator, so no report is kept for a verdict of its own.
    prisma.staff.findMany.mockResolvedValue([]);
    // Prep runs in one interactive transaction, against the same mock client.
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    prisma.eventAccess.findMany.mockResolvedValue([]);
    prisma.eventAccess.count.mockResolvedValue(0);
    // Moderation needs none of the events unless a test says otherwise.
    prisma.$queryRaw.mockResolvedValue([{ underReviewAt: null }]);
    prisma.report.count.mockResolvedValue(0);
    prisma.report.updateMany.mockResolvedValue({ count: 0 });
    prisma.report.findMany.mockResolvedValue([]);
    prisma.eventAccess.update.mockResolvedValue({ userId: "successor-user" } as never);
    prisma.photo.findMany.mockResolvedValue([]);
    prisma.photo.deleteMany.mockResolvedValue({ count: 0 });
    prisma.photo.updateMany.mockResolvedValue({ count: 0 });
    prisma.userDetails.findUnique.mockResolvedValue({ avatarS3Key: null } as never);
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    outbox = {
      enqueuePurge: jest.fn().mockResolvedValue(undefined),
      enqueueRekey: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AccountDeletionPrepService,
        { provide: PrismaService, useValue: prisma },
        { provide: AccountDeletionOutboxService, useValue: outbox },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    service = module.get(AccountDeletionPrepService);
  });

  it("does nothing and reports empty counts for an account with no events or photos", async () => {
    const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

    expect(result).toEqual({ summary: emptySummary, events: [] });
    expect(queued()).toEqual([]);
    expect(prisma.event.deleteMany).not.toHaveBeenCalled();
    expect(prisma.eventAccess.update).not.toHaveBeenCalled();
  });

  it("runs everything in a single transaction and logs an audit summary", async () => {
    await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: "user.account.deletion_prepared", userId, photoPolicy: "KEEP", audit: true }),
      expect.any(String),
    );
  });

  describe("events the account organises", () => {
    beforeEach(() => {
      prisma.eventAccess.findMany.mockResolvedValue([
        { eventId: coOrganizedEventId },
        { eventId: sharedEventId },
        { eventId: soloEventId },
      ] as never);
      prisma.eventAccess.count.mockImplementation(((args: { where: { eventId?: string; accessLevel?: string } }) =>
        Promise.resolve(args.where.eventId === coOrganizedEventId ? 1 : 0)) as never);
      prisma.eventAccess.findFirst.mockImplementation(((args: { where: { eventId?: string } }) =>
        Promise.resolve(args.where.eventId === sharedEventId ? { id: "successor-access" } : null)) as never);
      prisma.eventAccess.update.mockResolvedValue({ userId: "successor-user" } as never);
      prisma.photo.findMany.mockImplementation(((args: { where: { eventId?: string } }) =>
        Promise.resolve(
          args.where.eventId === soloEventId ? [{ s3Key: "photos/solo/a" }, { s3Key: "photos/solo/b" }] : [],
        )) as never);
      prisma.event.deleteMany.mockResolvedValue({ count: 1 });
    });

    it("says what happened to each event it organized alone, and leaves co-organized ones out", async () => {
      prisma.eventAccess.findMany.mockResolvedValue([
        { eventId: coOrganizedEventId, event: { title: "Co-hosted" } },
        { eventId: sharedEventId, event: { title: "Shared" } },
        { eventId: soloEventId, event: { title: "Solo" } },
      ] as never);

      const { events } = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(events).toEqual([
        { eventId: sharedEventId, title: "Shared", outcome: "HANDED_OVER" },
        { eventId: soloEventId, title: "Solo", outcome: "DELETED" },
      ]);
    });

    it("reports a solo event kept for review, and one that settling the reports let go as deleted", async () => {
      prisma.report.count.mockResolvedValue(1);
      const kept = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);
      expect(kept.events).toContainEqual(expect.objectContaining({ eventId: soloEventId, outcome: "KEPT_FOR_REVIEW" }));

      prisma.report.count.mockReset();
      prisma.report.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
      const released = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);
      expect(released.events).toContainEqual(expect.objectContaining({ eventId: soloEventId, outcome: "DELETED" }));
    });

    it("queues the keys it collects in its own transaction, so a later failure cannot lose them", async () => {
      await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(outbox.enqueuePurge).toHaveBeenCalledWith(prisma, userId, ["photos/solo/a", "photos/solo/b"]);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    describe("preview", () => {
      it("runs the same preparation and rolls it back, returning each event's outcome", async () => {
        let rolledBack = false;
        prisma.$transaction.mockImplementation(async (fn) => {
          try {
            return await (fn as (tx: unknown) => Promise<unknown>)(prisma);
          } catch (error) {
            rolledBack = true;
            throw error;
          }
        });

        const events = await service.preview(userId, AccountDeletionPhotoPolicy.DELETE);

        expect(rolledBack).toBe(true);
        expect(events.map((event) => event.outcome)).toEqual(["HANDED_OVER", "DELETED"]);
        // Nothing is logged as done: it never happened.
        expect(logger.info).not.toHaveBeenCalledWith(
          expect.objectContaining({ event: "user.account.deletion_prepared" }),
          expect.any(String),
        );
      });

      it("passes a real failure through", async () => {
        prisma.eventAccess.count.mockRejectedValue(new Error("db down"));

        await expect(service.preview(userId, AccountDeletionPhotoPolicy.KEEP)).rejects.toThrow("db down");
      });
    });

    it("leaves an event that still has another organizer untouched", async () => {
      await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      const successorSearches = prisma.eventAccess.findFirst.mock.calls.map(
        ([args]) => (args as { where: { eventId: string } }).where.eventId,
      );
      expect(successorSearches).not.toContain(coOrganizedEventId);
      expect(prisma.event.deleteMany).not.toHaveBeenCalledWith({ where: { id: coOrganizedEventId } });
    });

    it("moves the new organizer's open reports in the event to the platform, as any promotion does", async () => {
      // The first lookup only says which events to lock.
      prisma.report.findMany.mockResolvedValueOnce([]);
      prisma.report.findMany.mockResolvedValueOnce([{ id: "r-1" }] as never);
      prisma.$queryRaw.mockResolvedValue([
        {
          id: "r-1",
          eventId: sharedEventId,
          targetType: "MEMBER",
          photoId: null,
          reportedUserId: "successor-user",
          reason: "SPAM",
        },
      ]);

      await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(prisma.report.findMany).toHaveBeenCalledWith({
        where: { eventId: sharedEventId, reportedUserId: "successor-user", status: "OPEN", queue: "ORGANIZERS" },
        select: { id: true },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.escalated", escalationReasons: ["target_is_organizer"] }),
        expect.any(String),
      );
    });

    it("promotes the longest-standing member when the account was the only organizer", async () => {
      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(prisma.eventAccess.findFirst).toHaveBeenCalledWith({
        where: {
          eventId: sharedEventId,
          userId: { not: userId },
          user: { suspendedAt: null, deletionStartedAt: null },
        },
        // Participants before viewers, then oldest membership: deterministic, not random.
        orderBy: [{ accessLevel: "asc" }, { createdAt: "asc" }],
        select: { id: true, accessLevel: true },
      });
      expect(prisma.eventAccess.update).toHaveBeenCalledWith({
        where: { id: "successor-access" },
        data: { accessLevel: AccessLevel.ORGANIZER },
        select: { userId: true },
      });
      expect(result.summary.eventsHandedOver).toBe(1);
    });

    it("deletes an event nobody else is in and collects its photo keys", async () => {
      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(prisma.event.deleteMany).toHaveBeenCalledWith({ where: { id: soloEventId } });
      expect(result.summary.eventsDeleted).toBe(1);
      expect(queued()).toEqual(expect.arrayContaining(["photos/solo/a", "photos/solo/b"]));
    });

    it.each<[string, () => void]>([
      ["under review", () => prisma.$queryRaw.mockResolvedValue([{ underReviewAt: new Date() }])],
      ["with an OPEN report", () => prisma.report.count.mockResolvedValue(1)],
    ])("keeps an event nobody else is in while it is %s, for the platform", async (_, arrange) => {
      arrange();

      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(prisma.event.deleteMany).not.toHaveBeenCalled();
      expect(result.summary).toMatchObject({ eventsDeleted: 0, eventsKeptForModeration: 1 });
      expect(queued()).not.toEqual(expect.arrayContaining(["photos/solo/a"]));
    });

    it("deletes a kept event after all once settling the account's reports leaves nothing pending", async () => {
      // Open when first checked; closed by the account's own report settlement after.
      prisma.report.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(prisma.event.deleteMany).toHaveBeenCalledWith({ where: { id: soloEventId } });
      expect(result.summary).toMatchObject({ eventsDeleted: 1, eventsKeptForModeration: 0 });
    });

    it("collects the cover key of an event it deletes, next to its photo keys", async () => {
      const coverS3Key = `event-covers/${soloEventId}/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa`;
      prisma.event.findUnique.mockResolvedValue({ coverS3Key } as never);

      await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      // Only the event that is going away is asked for its cover, and before the row goes.
      expect(prisma.event.findUnique).toHaveBeenCalledTimes(1);
      expect(prisma.event.findUnique).toHaveBeenCalledWith({
        where: { id: soloEventId },
        select: { coverS3Key: true },
      });
      expect(prisma.event.findUnique.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.event.deleteMany.mock.invocationCallOrder[0],
      );
      expect(queued()).toEqual(["photos/solo/a", "photos/solo/b", coverS3Key]);
    });

    it("collects no cover key for a deleted event that has none", async () => {
      prisma.event.findUnique.mockResolvedValue({ coverS3Key: null } as never);

      await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(queued()).toEqual(["photos/solo/a", "photos/solo/b"]);
    });

    it("counts an event as deleted only when the row was actually still there", async () => {
      // A concurrent deletion of the last other member may have removed it first.
      prisma.event.deleteMany.mockResolvedValue({ count: 0 });

      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(result.summary.eventsDeleted).toBe(0);
    });

    it("ignores an organizer who is also deleting, and hands over instead of assuming cover", async () => {
      // Two organizers leaving at once is what used to leave an event with
      // nobody in charge: each counted the other as cover and skipped it.
      prisma.eventAccess.findMany.mockResolvedValue([{ eventId: sharedEventId }] as never);
      prisma.eventAccess.count.mockResolvedValue(0);

      await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(prisma.eventAccess.count).toHaveBeenCalledWith({
        where: {
          eventId: sharedEventId,
          accessLevel: AccessLevel.ORGANIZER,
          userId: { not: userId },
          user: { suspendedAt: null, deletionStartedAt: null },
        },
      });
      expect(prisma.eventAccess.update).toHaveBeenCalledWith({
        where: { id: "successor-access" },
        data: { accessLevel: AccessLevel.ORGANIZER },
        select: { userId: true },
      });
    });
  });

  describe("photos", () => {
    const pending = [
      { id: "pending-1", s3Key: "photos/u/e/pending-1" },
      { id: "pending-2", s3Key: "photos/u/e/pending-2" },
    ];
    const readyPhotoId = "99999999-9999-9999-9999-999999999999";
    const ready = [{ id: readyPhotoId, s3Key: "photos/u/e/ready-1" }];

    beforeEach(() => {
      prisma.photo.findMany.mockImplementation(((args: { where: { status?: PhotoStatus } }) =>
        Promise.resolve(args.where.status === PhotoStatus.PENDING ? pending : ready)) as never);
      prisma.photo.deleteMany.mockImplementation(((args: { where: { status?: PhotoStatus } }) =>
        Promise.resolve({
          count: args.where.status === PhotoStatus.PENDING ? pending.length : ready.length,
        })) as never);
      prisma.photo.updateMany.mockResolvedValue({ count: ready.length });
      prisma.report.updateMany.mockResolvedValue({ count: 0 });
    });

    it("always discards uploads in flight and collects their keys", async () => {
      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: pending.map((photo) => photo.id) }, status: PhotoStatus.PENDING },
      });
      expect(result.summary.uploadsDiscarded).toBe(2);
      expect(queued()).toEqual(expect.arrayContaining(pending.map((photo) => photo.s3Key)));
    });

    it("keeps uploaded photos in the event with no uploader by default", async () => {
      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(prisma.photo.updateMany).toHaveBeenCalledWith({ where: { addedById: userId }, data: { addedById: null } });
      expect(prisma.photo.deleteMany).not.toHaveBeenCalledWith({ where: { addedById: userId } });
      expect(result.summary).toMatchObject({ photosKept: 1, photosDeleted: 0 });
      // A kept photo's object must not be purged.
      expect(queued()).not.toContain("photos/u/e/ready-1");
      // The kept photo is still there to judge, so its reports stay open.
      expect(prisma.report.updateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ photoId: expect.anything() as unknown }) as unknown,
        }),
      );
    });

    it("removes uploaded photos everywhere when asked to", async () => {
      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.DELETE);

      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { addedById: userId } });
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      expect(result.summary).toMatchObject({ photosKept: 0, photosDeleted: 1, uploadsDiscarded: 2 });
      expect(queued()).toEqual(expect.arrayContaining(["photos/u/e/ready-1", "photos/u/e/pending-1"]));
    });

    it("closes the OPEN reports on the photos it removes, before removing them", async () => {
      prisma.report.updateMany.mockResolvedValue({ count: 2 });
      // The first lookup only says which events to lock.
      prisma.report.findMany.mockResolvedValueOnce([]);
      prisma.report.findMany.mockResolvedValueOnce([
        {
          id: "r-1",
          photoId: readyPhotoId,
          queue: "ORGANIZERS",
          reason: "SPAM",
          reporterId: null,
          reportedUserId: userId,
        },
      ] as never);

      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.DELETE);

      expect(prisma.report.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["r-1"] }, status: "OPEN" },
        data: {
          status: "TARGET_GONE",
          closedReason: "PHOTO_DELETED",
          closedByRole: "SUBJECT",
          resolvedById: userId,
          resolvedAt: expect.any(Date) as unknown,
        },
      });
      expect(prisma.report.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.photo.deleteMany.mock.invocationCallOrder.at(-1)!,
      );
      expect(result.summary.reportsClosed).toBe(2);
    });
  });

  describe("member reports about the account", () => {
    it("closes the ones that aren't severe as TARGET_GONE, ACCOUNT_DELETED, whatever the photo policy", async () => {
      prisma.report.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(prisma.report.updateMany).toHaveBeenCalledWith({
        where: {
          reportedUserId: userId,
          targetType: "MEMBER",
          status: "OPEN",
          reason: { notIn: ["NUDITY_OR_SEXUAL", "VIOLENCE", "CHILD_SAFETY", "NON_CONSENSUAL_INTIMATE_IMAGE"] },
        },
        data: expect.objectContaining({ status: "TARGET_GONE", closedReason: "ACCOUNT_DELETED" }) as unknown,
      });
      expect(result.summary.memberReportsClosed).toBe(1);
    });
  });

  describe("kept photos that name their uploader", () => {
    const eventId = "99999999-0000-0000-0000-000000000009";
    const keyOf = (uploader: string, photoId: string) => `photos/${uploader}/${eventId}/${photoId}`;

    it("queues the move off the old key for each kept photo that still carries the account's id", async () => {
      const named = {
        id: "aaaaaaaa-0000-0000-0000-000000000001",
        eventId,
        s3Key: keyOf(userId, "aaaaaaaa-0000-0000-0000-000000000001"),
      };
      const fresh = {
        id: "aaaaaaaa-0000-0000-0000-000000000002",
        eventId,
        s3Key: `photos/${eventId}/aaaaaaaa-0000-0000-0000-000000000002`,
      };
      prisma.photo.findMany.mockImplementation(((args: { where: { status?: string; eventId?: string } }) =>
        Promise.resolve(args.where.status || args.where.eventId ? [] : [named, fresh])) as never);

      await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      // In prep's transaction, before the uploader link is cut.
      expect(outbox.enqueueRekey).toHaveBeenCalledWith(prisma, userId, [named]);
      expect(outbox.enqueueRekey.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.photo.updateMany.mock.invocationCallOrder[0],
      );
    });

    it("moves nothing when the photos are deleted instead", async () => {
      await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.DELETE);

      expect(outbox.enqueueRekey).not.toHaveBeenCalled();
    });
  });

  describe("avatar", () => {
    const avatarS3Key = `avatars/${userId}/99999999-9999-9999-9999-999999999999`;

    it("queues the avatar object for the purge and leaves the row to the cascade", async () => {
      prisma.userDetails.findUnique.mockResolvedValue({ avatarS3Key } as never);

      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(prisma.userDetails.findUnique).toHaveBeenCalledWith({
        where: { userId },
        select: { avatarS3Key: true },
      });
      expect(result).toEqual({ summary: { ...emptySummary, avatarQueued: true }, events: [] });
      expect(queued()).toEqual([avatarS3Key]);
      expect(prisma.userDetails.update).not.toHaveBeenCalled();
      expect(prisma.userDetails.updateMany).not.toHaveBeenCalled();
    });

    it("queues it whatever the photo policy: an avatar is never shared content", async () => {
      prisma.userDetails.findUnique.mockResolvedValue({ avatarS3Key } as never);

      await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.DELETE);

      expect(queued()).toEqual([avatarS3Key]);
    });

    it("finds the same key again on a resumed saga", async () => {
      prisma.userDetails.findUnique.mockResolvedValue({ avatarS3Key } as never);

      const first = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);
      const second = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(second).toEqual(first);
      expect(queued(1)).toEqual(queued(0));
    });

    it("queues nothing for an account that never onboarded", async () => {
      prisma.userDetails.findUnique.mockResolvedValue(null);

      const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

      expect(result).toEqual({ summary: emptySummary, events: [] });
      expect(queued()).toEqual([]);
    });
  });

  it("is idempotent: a second pass over an already-prepared account changes nothing", async () => {
    // Events handed over now have another organizer, and the photos are settled.
    prisma.eventAccess.findMany.mockResolvedValue([{ eventId: sharedEventId }] as never);
    prisma.eventAccess.count.mockResolvedValue(1);

    const result = await service.prepareRelatedData(userId, AccountDeletionPhotoPolicy.KEEP);

    expect(prisma.eventAccess.update).not.toHaveBeenCalled();
    expect(prisma.event.deleteMany).not.toHaveBeenCalled();
    expect(result).toEqual({ summary: emptySummary, events: [] });
    expect(queued()).toEqual([]);
  });
});
