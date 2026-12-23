import { ConfigService } from "@nestjs/config";
import { Test, TestingModule } from "@nestjs/testing";
import { Plan, PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { EventPlanService } from "src/plans/event-plan.service";
import { PrismaService } from "src/prisma/prisma.service";
import { GalleryCloseService } from "./gallery-close.service";
import { PhotoPurgeService } from "./photo-purge.service";
import { GALLERY_CLOSE_PHOTO_CHUNK_SIZE } from "./photos.constants";

// Prisma is mocked (docs/testing.md), so this spec pins the queries and their
// order, not the rows the compiled SQL returns.
describe("GalleryCloseService", () => {
  let service: GalleryCloseService;
  let prisma: DeepMockProxy<PrismaClient>;
  let purge: { purgeObjects: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; error: jest.Mock; warn: jest.Mock };

  const now = new Date("2026-11-01T12:00:00.000Z");
  const batchSize = 100;
  const freePlan: Plan = {
    id: "f0000000-0000-4000-8000-000000000001",
    code: "FREE",
    version: 1,
    memberLimit: 30,
    storageLimitBytes: 3n * 1024n ** 3n,
    galleryWindowDays: 30,
    galleryWindowOptions: [],
    createdAt: new Date("2026-10-01T00:00:00.000Z"),
  };
  const due = (id: string) => ({ id, planId: freePlan.id, galleryClosesAt: new Date("2026-11-01T11:00:00.000Z") });
  const photo = (id: string, sizeBytes = 1000) => ({ id, s3Key: `photos/u/e/${id}`, sizeBytes });
  const removable = {
    AND: [
      { reports: { none: { status: "OPEN" } }, event: { suspendedAt: null, underReviewAt: null } },
      { event: { galleryClosedAt: { not: null } } },
    ],
  };

  /** The first findMany is the due galleries, the second the closed ones to sweep. */
  const mockPasses = (dueGalleries: ReturnType<typeof due>[], leftovers: { id: string }[] = []) =>
    prisma.event.findMany.mockResolvedValueOnce(dueGalleries as never).mockResolvedValueOnce(leftovers as never);

  /** A chunk of photos to remove: picked, then found still removable once their rows are locked. */
  const mockChunk = (photos: ReturnType<typeof photo>[], stillRemovable = photos) =>
    prisma.photo.findMany.mockResolvedValueOnce(photos as never).mockResolvedValueOnce(stillRemovable as never);

  /** The updates that closed a gallery; the other one a run makes marks the emptied ones. */
  const claims = () => prisma.event.updateMany.mock.calls.filter(([{ data }]) => "galleryClosedAt" in data);

  /** The saved summary of what a gallery held when it closed (gallery-summary.ts, checked in test/db). */
  const mockHeld = (photos: number, bytes: bigint) =>
    prisma.gallerySummary.findUniqueOrThrow.mockResolvedValue({ members: 12, photos, bytes } as never);

  beforeEach(async () => {
    prisma = mockDeep<PrismaClient>();
    prisma.plan.findUnique.mockResolvedValue(freePlan);
    prisma.event.findMany.mockResolvedValue([]);
    prisma.event.updateMany.mockResolvedValue({ count: 1 });
    // The claim, the summary and the escalation run in one transaction on the same client.
    prisma.$transaction.mockImplementation(((fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)) as never);
    // The row locks; what they guard is read with findMany.
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.photo.findMany.mockResolvedValue([]);
    prisma.photo.deleteMany.mockResolvedValue({ count: 0 });
    prisma.photo.count.mockResolvedValue(0);
    // No open report in the gallery unless a test says otherwise.
    prisma.report.findMany.mockResolvedValue([]);
    mockHeld(0, 0n);
    purge = { purgeObjects: jest.fn().mockResolvedValue({ requested: 0, deleted: 0, failed: 0 }) };
    logger = { setContext: jest.fn(), info: jest.fn(), error: jest.fn(), warn: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GalleryCloseService,
        EventPlanService,
        { provide: PrismaService, useValue: prisma },
        { provide: PhotoPurgeService, useValue: purge },
        { provide: ConfigService, useValue: { getOrThrow: jest.fn(() => batchSize) } },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    service = module.get(GalleryCloseService);
  });

  it("picks at most a batch of open galleries past their close time, the longest overdue first", async () => {
    await service.closeDueGalleries(now);

    expect(prisma.event.findMany).toHaveBeenNthCalledWith(1, {
      where: { galleryClosedAt: null, galleryClosesAt: { lte: now } },
      orderBy: { galleryClosesAt: "asc" },
      take: batchSize,
      select: { id: true, planId: true, galleryClosesAt: true },
    });
  });

  it("does nothing on an idle run", async () => {
    await expect(service.closeDueGalleries(now)).resolves.toEqual({
      closed: 0,
      swept: 0,
      photosRemoved: 0,
      bytesRemoved: "0",
      photosKept: 0,
      failed: 0,
    });
    expect(claims()).toEqual([]);
    expect(purge.purgeObjects).not.toHaveBeenCalled();
  });

  it("marks galleries emptied once they hold no photo, kept ones included, and have been closed for half an hour", async () => {
    await service.closeDueGalleries(now);

    expect(prisma.event.updateMany).toHaveBeenCalledWith({
      where: {
        galleryEmptiedAt: null,
        galleryClosedAt: { lte: new Date("2026-11-01T11:30:00.000Z") },
        photos: { none: {} },
      },
      data: { galleryEmptiedAt: now },
    });
  });

  describe("closing a due gallery", () => {
    beforeEach(() => {
      mockPasses([due("event-1")]);
      mockHeld(3, 3000n);
      mockChunk([photo("p1"), photo("p2")]);
      prisma.photo.count.mockResolvedValue(1);
    });

    it("claims it only while it is still open and due", async () => {
      await service.closeDueGalleries(now);

      expect(prisma.event.updateMany).toHaveBeenCalledWith({
        where: { id: "event-1", galleryClosedAt: null, galleryClosesAt: { lte: now } },
        data: { galleryClosedAt: now },
      });
    });

    it("removes every photo without an OPEN report, deleting the rows before purging their objects", async () => {
      await service.closeDueGalleries(now);

      expect(prisma.photo.findMany).toHaveBeenCalledWith({
        where: { eventId: "event-1", ...removable },
        take: GALLERY_CLOSE_PHOTO_CHUNK_SIZE,
        select: { id: true },
      });
      // Looked at again under the lock, so one reported since stays.
      expect(prisma.photo.findMany).toHaveBeenCalledWith({
        where: { id: { in: ["p1", "p2"] }, ...removable },
        select: { id: true, s3Key: true, sizeBytes: true },
      });
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["p1", "p2"] } } });
      expect(purge.purgeObjects).toHaveBeenCalledWith(["photos/u/e/p1", "photos/u/e/p2"], {
        event: "event.gallery.photos_purged",
        eventId: "event-1",
      });
      expect(prisma.photo.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
        purge.purgeObjects.mock.invocationCallOrder[0],
      );
    });

    it("logs what the gallery held when it closed, for pricing", async () => {
      await service.closeDueGalleries(now);

      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "event.gallery.closed",
          eventId: "event-1",
          plan: "FREE",
          planVersion: 1,
          members: 12,
          photos: 3,
          bytes: "3000",
          photosRemoved: 2,
          photosKept: 1,
          audit: true,
        }),
        expect.any(String),
      );
    });

    it("moves the gallery's open organizer reports to the platform: nobody in the event can see the photos now", async () => {
      mockPasses([due("event-1")]);
      prisma.report.findMany.mockResolvedValue([{ id: "r-1" }] as never);
      prisma.$queryRaw.mockResolvedValue([
        { id: "r-1", eventId: "event-1", targetType: "PHOTO", photoId: "p-1", reportedUserId: null, reason: "SPAM" },
      ]);

      await service.closeDueGalleries(now);

      expect(prisma.report.findMany).toHaveBeenCalledWith({
        where: { eventId: "event-1", status: "OPEN", queue: "ORGANIZERS" },
        select: { id: true },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.escalated", reportId: "r-1", escalationReasons: ["gallery_closed"] }),
        expect.any(String),
      );
    });

    it("reports the run's totals", async () => {
      await expect(service.closeDueGalleries(now)).resolves.toEqual({
        closed: 1,
        swept: 0,
        photosRemoved: 2,
        bytesRemoved: "2000",
        photosKept: 1,
        failed: 0,
      });
    });
  });

  it("leaves a gallery alone when the claim finds it already closed or moved later", async () => {
    mockPasses([due("event-1")]);
    prisma.event.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.closeDueGalleries(now)).resolves.toMatchObject({ closed: 0, photosRemoved: 0 });
    expect(prisma.photo.findMany).not.toHaveBeenCalled();
    expect(purge.purgeObjects).not.toHaveBeenCalled();
  });

  it("removes a large gallery a chunk at a time", async () => {
    mockPasses([due("event-1")]);
    const fullChunk = Array.from({ length: GALLERY_CLOSE_PHOTO_CHUNK_SIZE }, (_, index) => photo(`p${index}`));
    mockChunk(fullChunk);
    mockChunk([photo("last")]);

    await expect(service.closeDueGalleries(now)).resolves.toMatchObject({
      photosRemoved: GALLERY_CLOSE_PHOTO_CHUNK_SIZE + 1,
    });
    expect(prisma.photo.deleteMany).toHaveBeenCalledTimes(2);
    expect(purge.purgeObjects).toHaveBeenCalledTimes(2);
  });

  it("keeps a photo reported since it was picked, and goes on to the next chunk", async () => {
    mockPasses([due("event-1")]);
    const fullChunk = Array.from({ length: GALLERY_CLOSE_PHOTO_CHUNK_SIZE }, (_, index) => photo(`p${index}`));
    mockChunk(fullChunk, fullChunk.slice(1));
    mockChunk([photo("last")]);

    await expect(service.closeDueGalleries(now)).resolves.toMatchObject({
      photosRemoved: GALLERY_CLOSE_PHOTO_CHUNK_SIZE,
    });
    expect(purge.purgeObjects).not.toHaveBeenCalledWith(expect.arrayContaining(["photos/u/e/p0"]), expect.anything());
  });

  it("sweeps galleries closed earlier that still hold photos no OPEN report needs", async () => {
    mockPasses([], [{ id: "event-2" }]);
    mockChunk([photo("p3", 2500)]);

    await expect(service.closeDueGalleries(now)).resolves.toMatchObject({
      closed: 0,
      swept: 1,
      photosRemoved: 1,
      bytesRemoved: "2500",
    });
    expect(prisma.event.findMany).toHaveBeenNthCalledWith(2, {
      where: {
        galleryEmptiedAt: null,
        galleryClosedAt: { not: null },
        suspendedAt: null,
        underReviewAt: null,
        photos: { some: removable },
      },
      take: batchSize,
      select: { id: true },
    });
    expect(claims()).toEqual([]);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: "event.gallery.swept", eventId: "event-2", photosRemoved: 1, audit: true }),
      expect.any(String),
    );
  });

  it("logs and counts a gallery that fails, and carries on with the next", async () => {
    mockPasses([due("event-1"), due("event-2")]);
    prisma.event.updateMany.mockRejectedValueOnce(new Error("deadlock")).mockResolvedValueOnce({ count: 1 });

    await expect(service.closeDueGalleries(now)).resolves.toMatchObject({ closed: 1, failed: 1 });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "event.gallery_close.failed", eventId: "event-1" }),
      expect.any(String),
    );
  });

  describe("a gallery whose close fails after the claim", () => {
    /**
     * Answers the due query and the sweep query from the claim state, the way
     * the database would between two runs. The claim stays once its
     * transaction commits; a transaction that throws rolls it back. The sweep
     * query only matches while removable photos are left.
     */
    const answerFromClaimState = (removableLeft: () => boolean) => {
      let claimed = false;
      prisma.event.updateMany.mockImplementation((({ data }: { data: object }) => {
        if ("galleryClosedAt" in data) claimed = true;
        return Promise.resolve({ count: 1 });
      }) as never);
      prisma.$transaction.mockImplementation((async (fn: (tx: typeof prisma) => Promise<unknown>) => {
        try {
          return await fn(prisma);
        } catch (error) {
          claimed = false;
          throw error;
        }
      }) as never);
      prisma.event.findMany.mockImplementation(((args: { where: { galleryClosedAt: unknown } }) => {
        if (args.where.galleryClosedAt === null) return Promise.resolve(claimed ? [] : [due("event-1")]);
        return Promise.resolve(claimed && removableLeft() ? [{ id: "event-1" }] : []);
      }) as never);
    };

    it("escalates a closed gallery's open organizer reports on a later run when the escalation failed after the claim", async () => {
      // The gallery holds only the reported photo, which no removal touches.
      answerFromClaimState(() => false);
      prisma.report.findMany.mockResolvedValue([{ id: "r-1" }] as never);
      prisma.$queryRaw.mockRejectedValueOnce(new Error("connection reset")).mockResolvedValue([
        {
          id: "r-1",
          eventId: "event-1",
          targetType: "PHOTO",
          photoId: "p-1",
          reportedUserId: null,
          reason: "SPAM",
        },
      ]);

      await expect(service.closeDueGalleries(now)).resolves.toMatchObject({ closed: 0, failed: 1 });
      expect(logger.warn).not.toHaveBeenCalled();

      await service.closeDueGalleries(new Date(now.getTime() + 60 * 60 * 1000));

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "report.escalated",
          reportId: "r-1",
          escalationReasons: ["gallery_closed"],
        }),
        expect.any(String),
      );
    });

    it("keeps every photo of a gallery whose summary can't be saved, and closes it on a later run", async () => {
      answerFromClaimState(() => false);
      let summariesFail = true;
      prisma.$executeRaw.mockImplementation(((sql: TemplateStringsArray) =>
        summariesFail && sql.join("").includes('INSERT INTO "GallerySummary"')
          ? Promise.reject(new Error("connection reset"))
          : Promise.resolve(1)) as never);

      await expect(service.closeDueGalleries(now)).resolves.toMatchObject({ closed: 0, failed: 1 });
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();

      summariesFail = false;
      await expect(service.closeDueGalleries(new Date(now.getTime() + 60 * 60 * 1000))).resolves.toMatchObject({
        closed: 1,
        failed: 0,
      });
    });

    it("counts a gallery failed when purging throws after the claim, and the next sweep empties it", async () => {
      const fullChunk = Array.from({ length: GALLERY_CLOSE_PHOTO_CHUNK_SIZE }, (_, index) => photo(`p${index}`));
      let photosLeft = true;
      answerFromClaimState(() => photosLeft);
      // The close deletes the first chunk's rows, then purging its objects
      // throws. The sweep pass after it finds the chunk the close never reached.
      mockChunk(fullChunk);
      prisma.photo.findMany.mockImplementationOnce((() => {
        photosLeft = false;
        return Promise.resolve([photo("last", 2500)]);
      }) as never);
      prisma.photo.findMany.mockResolvedValueOnce([photo("last", 2500)] as never);
      purge.purgeObjects.mockRejectedValueOnce(new Error("evidence copy failed"));

      await expect(service.closeDueGalleries(now)).resolves.toMatchObject({
        closed: 0,
        swept: 1,
        failed: 1,
        photosKept: 0,
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "event.gallery_close.failed", eventId: "event-1" }),
        expect.any(String),
      );
      expect(prisma.photo.deleteMany).toHaveBeenLastCalledWith({ where: { id: { in: ["last"] } } });
      expect(purge.purgeObjects).toHaveBeenLastCalledWith(["photos/u/e/last"], {
        event: "event.gallery.photos_purged",
        eventId: "event-1",
      });

      // Nothing is left to remove, so a later run finds no work.
      await expect(service.closeDueGalleries(new Date(now.getTime() + 60 * 60 * 1000))).resolves.toMatchObject({
        closed: 0,
        swept: 0,
        failed: 0,
      });
      expect(claims()).toHaveLength(1);
    });
  });
});
