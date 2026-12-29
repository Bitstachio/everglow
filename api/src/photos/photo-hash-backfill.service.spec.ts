import { prismaQuery } from "@casl/prisma";
import { ConfigService } from "@nestjs/config";
import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { buildEvidenceServiceMock, EvidenceServiceMock } from "src/moderation/evidence/testing/evidence-service.mock";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { PhotoHashBackfillService } from "./photo-hash-backfill.service";
import { PHOTO_HASH_TIMEOUT_MS } from "./photos.constants";

describe("PhotoHashBackfillService", () => {
  const now = new Date("2027-01-10T12:00:00.000Z");
  const eventId = "66666666-6666-4666-8666-666666666666";
  const addedById = "11111111-1111-4111-8111-111111111111";
  const a = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", s3Key: "photos/u/e/a", eventId, addedById };
  const b = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", s3Key: "photos/u/e/b", eventId, addedById };
  const hashA = "aa".repeat(32);
  const hashB = "bb".repeat(32);

  let prisma: DeepMockProxy<PrismaClient>;
  let s3Service: { sha256OfObject: jest.Mock };
  let evidence: EvidenceServiceMock;
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let service: PhotoHashBackfillService;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    prisma.photo.updateMany.mockResolvedValue({ count: 1 });
    // No cover or profile picture is waiting for a hash.
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.$executeRaw.mockResolvedValue(1);
    // After the scan a test queues: no other photos with the same bytes.
    prisma.photo.findMany.mockResolvedValue([]);
    s3Service = {
      sha256OfObject: jest.fn((key: string) => Promise.resolve(key.endsWith("a") ? hashA : hashB)),
    };
    evidence = buildEvidenceServiceMock();
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const config = { getOrThrow: jest.fn((key: string) => (key === "photos.hashBackfillBatchSize" ? 50 : undefined)) };
    service = new PhotoHashBackfillService(
      prisma as unknown as PrismaService,
      s3Service as unknown as S3Service,
      evidence as unknown as EvidenceService,
      config as unknown as ConfigService,
      logger as unknown as PinoLogger,
    );
  });

  it("hashes a batch of READY photos without a hash, oldest untouched first", async () => {
    prisma.photo.findMany.mockResolvedValueOnce([a, b] as never);

    await expect(service.runBackfill(now)).resolves.toEqual({ hashed: 2, failed: 0, removedImageMatches: 0 });

    expect(prisma.photo.findMany).toHaveBeenCalledWith({
      where: { status: "READY", sha256: null },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: 50,
      select: { id: true, s3Key: true, eventId: true, addedById: true },
    });
    expect(s3Service.sha256OfObject).toHaveBeenCalledWith(a.s3Key, { timeoutMs: PHOTO_HASH_TIMEOUT_MS });
    // Guarded on a null hash, so a concurrent writer's hash is never overwritten.
    expect(prisma.photo.updateMany).toHaveBeenCalledWith({
      where: { id: a.id, sha256: null },
      data: { sha256: hashA },
    });
    expect(prisma.photo.updateMany).toHaveBeenCalledWith({
      where: { id: b.id, sha256: null },
      data: { sha256: hashB },
    });
    expect(evidence.removeKnownImages).toHaveBeenCalledWith([hashA, hashB], now);
  });

  it("does nothing when every photo has its hash", async () => {
    prisma.photo.findMany.mockResolvedValue([]);

    await expect(service.runBackfill(now)).resolves.toEqual({ hashed: 0, failed: 0, removedImageMatches: 0 });
    expect(s3Service.sha256OfObject).not.toHaveBeenCalled();
  });

  it("moves a photo it can't read behind the rest of the queue", async () => {
    prisma.photo.findMany.mockResolvedValueOnce([a, b] as never);
    s3Service.sha256OfObject.mockImplementation((key: string) =>
      key.endsWith("a") ? Promise.reject(new Error("gone")) : Promise.resolve(hashB),
    );

    await expect(service.runBackfill(now)).resolves.toEqual({ hashed: 1, failed: 1, removedImageMatches: 0 });

    expect(prisma.photo.updateMany).toHaveBeenCalledWith({
      where: { id: a.id, sha256: null },
      data: { updatedAt: now },
    });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: "photo.hash_backfill.read_failed", failed: 1 }),
      expect.any(String),
    );
  });

  it("removes photos that turn out to be copies of an image already removed", async () => {
    prisma.photo.findMany.mockResolvedValueOnce([a, b] as never);
    evidence.removeKnownImages.mockResolvedValue(1);

    await expect(service.runBackfill(now)).resolves.toEqual({ hashed: 2, failed: 0, removedImageMatches: 1 });

    expect(evidence.removeKnownImages).toHaveBeenCalledWith([hashA, hashB], now);
  });

  it("hashes covers and profile pictures too, and matches them with the removed images", async () => {
    prisma.photo.findMany.mockResolvedValueOnce([]);
    prisma.$queryRaw
      .mockResolvedValueOnce([{ id: "event-1", s3Key: "event-covers/e/a" }])
      .mockResolvedValueOnce([{ id: "details-1", s3Key: "avatars/u/b" }]);
    evidence.removeKnownImages.mockResolvedValue(1);

    await expect(service.runBackfill(now)).resolves.toEqual({ hashed: 2, failed: 0, removedImageMatches: 1 });

    // The key that was read is part of the write, so a newer image never gets this one's hash.
    const writes = prisma.$executeRaw.mock.calls.map(([sql, ...values]) => [
      (sql as TemplateStringsArray).join("?"),
      values,
    ]);
    expect(writes).toEqual([
      [expect.stringContaining('UPDATE "Event" SET "coverSha256"'), [hashA, "event-1", "event-covers/e/a"]],
      [expect.stringContaining('UPDATE "UserDetails" SET "avatarSha256"'), [hashB, "details-1", "avatars/u/b"]],
    ]);
    expect(evidence.removeKnownImages).toHaveBeenCalledWith([hashA, hashB], now);
  });

  it("counts a cover it can't read as failed and writes nothing for it", async () => {
    prisma.photo.findMany.mockResolvedValueOnce([]);
    prisma.$queryRaw.mockResolvedValueOnce([{ id: "event-1", s3Key: "event-covers/e/a" }]).mockResolvedValueOnce([]);
    s3Service.sha256OfObject.mockRejectedValue(new Error("gone"));

    await expect(service.runBackfill(now)).resolves.toEqual({ hashed: 0, failed: 1, removedImageMatches: 0 });

    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it("does not count a photo deleted or hashed elsewhere between the scan and the update as hashed", async () => {
    prisma.photo.findMany.mockResolvedValueOnce([a, b] as never);
    // b is gone, or a confirm wrote its hash first: the null-hash guard matches nothing.
    prisma.photo.updateMany.mockImplementation((({ where }: { where: { id: string } }) =>
      Promise.resolve({ count: where.id === b.id ? 0 : 1 })) as never);

    const result = await service.runBackfill(now);

    expect(result.hashed).toBe(1);
  });

  it("keeps the hashes it wrote when the removed-image lookup then fails, and rethrows", async () => {
    prisma.photo.findMany.mockResolvedValueOnce([a, b] as never);
    const lookupFailure = new Error("db down");
    evidence.removeKnownImages.mockRejectedValue(lookupFailure);

    await expect(service.runBackfill(now)).rejects.toBe(lookupFailure);

    // Each hash is its own write, outside any transaction, so nothing rolls back.
    expect(prisma.photo.updateMany).toHaveBeenCalledWith({
      where: { id: a.id, sha256: null },
      data: { sha256: hashA },
    });
    expect(prisma.photo.updateMany).toHaveBeenCalledWith({
      where: { id: b.id, sha256: null },
      data: { sha256: hashB },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.photo.updateMany.mock.invocationCallOrder[1]).toBeLessThan(
      evidence.removeKnownImages.mock.invocationCallOrder[0],
    );
  });

  describe("a photo that turns out to be a second copy of its uploader's own photo in the event", () => {
    type Row = typeof a & { sha256: string | null; status: string };
    const otherEventId = "77777777-7777-4777-8777-777777777777";
    const otherUploaderId = "22222222-2222-4222-8222-222222222222";
    const copiesKept = () =>
      logger.info.mock.calls
        .map(([fields]: [{ event: string }]) => fields)
        .filter((fields) => fields.event === "photo.hash_backfill.copies_kept");

    /** Serves every photo read and write from `rows`, applying its where as Postgres would. */
    const useTable = (rows: Row[]) => {
      const matching = (where: object | undefined) => (row: Row) =>
        !where || Boolean(prismaQuery(where as never)(row as never));
      prisma.photo.findMany.mockImplementation((({ where }: { where?: object }) =>
        Promise.resolve(rows.filter(matching(where)).map((row) => ({ ...row })))) as never);
      prisma.photo.updateMany.mockImplementation((({ where, data }: { where?: object; data: object }) => {
        const hits = rows.filter(matching(where));
        hits.forEach((row) => Object.assign(row, data));
        return Promise.resolve({ count: hits.length });
      }) as never);
    };

    beforeEach(() => {
      s3Service.sha256OfObject.mockResolvedValue(hashA);
    });

    it("keeps both photos and logs their ids", async () => {
      // a was confirmed with its hash; b, the same bytes, was confirmed while the hash read timed out.
      const rows = [
        { ...a, sha256: hashA, status: "READY" },
        { ...b, sha256: null, status: "READY" },
      ];
      useTable(rows);

      await expect(service.runBackfill(now)).resolves.toEqual({ hashed: 1, failed: 0, removedImageMatches: 0 });

      expect(copiesKept()).toEqual([{ event: "photo.hash_backfill.copies_kept", sets: 1, photoIds: [a.id, b.id] }]);
      expect(rows.map((row) => [row.status, row.sha256])).toEqual([
        ["READY", hashA],
        ["READY", hashA],
      ]);
      expect(prisma.photo.delete).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      // The scan, and one lookup for the batch.
      expect(prisma.photo.findMany).toHaveBeenCalledTimes(2);
    });

    it("logs one set when both copies are hashed in the same run", async () => {
      useTable([
        { ...a, sha256: null, status: "READY" },
        { ...b, sha256: null, status: "READY" },
      ]);

      await service.runBackfill(now);

      expect(copiesKept()).toEqual([expect.objectContaining({ sets: 1, photoIds: [a.id, b.id] })]);
      expect(prisma.photo.findMany).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["another member's copy", { addedById: otherUploaderId }],
      ["the uploader's copy in another event", { eventId: otherEventId }],
      ["an upload that is not confirmed", { status: "PENDING" }],
    ])("does not log %s", async (_, difference) => {
      useTable([
        { ...a, sha256: hashA, status: "READY", ...difference },
        { ...b, sha256: null, status: "READY" },
      ]);

      await service.runBackfill(now);

      expect(copiesKept()).toEqual([]);
    });

    it("does not pair photos that only match other photos of the batch one column at a time", async () => {
      // Every row's event, uploader and hash is in the batch, but no two rows share all three.
      useTable([
        { ...a, sha256: null, status: "READY" },
        { ...b, eventId: otherEventId, addedById: otherUploaderId, sha256: null, status: "READY" },
        { ...a, id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", eventId: otherEventId, sha256: hashA, status: "READY" },
      ]);

      await service.runBackfill(now);

      expect(copiesKept()).toEqual([]);
    });

    it("does not pair photos kept from deleted accounts, whose uploader is unknown", async () => {
      useTable([
        { ...a, addedById: null as never, sha256: hashA, status: "READY" },
        { ...b, addedById: null as never, sha256: null, status: "READY" },
      ]);

      await service.runBackfill(now);

      expect(copiesKept()).toEqual([]);
      expect(prisma.photo.findMany).toHaveBeenCalledTimes(1);
    });

    it("looks only after copies of a removed image are gone", async () => {
      useTable([{ ...b, sha256: null, status: "READY" }]);

      await service.runBackfill(now);

      expect(evidence.removeKnownImages.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.photo.findMany.mock.invocationCallOrder[1],
      );
    });
  });
});
