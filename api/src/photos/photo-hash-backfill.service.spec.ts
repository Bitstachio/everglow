import { prismaQuery } from "@casl/prisma";
import { ConfigService } from "@nestjs/config";
import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { buildEvidenceServiceMock, EvidenceServiceMock } from "src/moderation/evidence/testing/evidence-service.mock";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { PhotoHashBackfillService } from "./photo-hash-backfill.service";
import { PHOTO_HASH_TIMEOUT_MS } from "./photos.constants";

describe("PhotoHashBackfillService", () => {
  const now = new Date("2027-01-10T12:00:00.000Z");
  const a = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", s3Key: "photos/u/e/a" };
  const b = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", s3Key: "photos/u/e/b" };
  const hashA = "aa".repeat(32);
  const hashB = "bb".repeat(32);

  let prisma: DeepMockProxy<PrismaClient>;
  let s3Service: { sha256OfObject: jest.Mock };
  let identicalCopies: { findRemovedImages: jest.Mock; removeCopies: jest.Mock };
  let evidence: EvidenceServiceMock;
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let service: PhotoHashBackfillService;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    prisma.photo.updateMany.mockResolvedValue({ count: 1 });
    s3Service = {
      sha256OfObject: jest.fn((key: string) => Promise.resolve(key.endsWith("a") ? hashA : hashB)),
    };
    identicalCopies = {
      findRemovedImages: jest.fn().mockResolvedValue(new Map()),
      removeCopies: jest.fn().mockResolvedValue([]),
    };
    evidence = buildEvidenceServiceMock();
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const config = { getOrThrow: jest.fn((key: string) => (key === "photos.hashBackfillBatchSize" ? 50 : undefined)) };
    service = new PhotoHashBackfillService(
      prisma as unknown as PrismaService,
      s3Service as unknown as S3Service,
      identicalCopies as unknown as IdenticalCopiesService,
      evidence as unknown as EvidenceService,
      config as unknown as ConfigService,
      logger as unknown as PinoLogger,
    );
  });

  it("hashes a batch of READY photos without a hash, oldest untouched first", async () => {
    prisma.photo.findMany.mockResolvedValue([a, b] as never);

    await expect(service.runBackfill(now)).resolves.toEqual({ hashed: 2, failed: 0, removedImageMatches: 0 });

    expect(prisma.photo.findMany).toHaveBeenCalledWith({
      where: { status: "READY", sha256: null },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: 50,
      select: { id: true, s3Key: true },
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
    expect(identicalCopies.removeCopies).not.toHaveBeenCalled();
  });

  it("does nothing when every photo has its hash", async () => {
    prisma.photo.findMany.mockResolvedValue([]);

    await expect(service.runBackfill(now)).resolves.toEqual({ hashed: 0, failed: 0, removedImageMatches: 0 });
    expect(s3Service.sha256OfObject).not.toHaveBeenCalled();
  });

  it("moves a photo it can't read behind the rest of the queue", async () => {
    prisma.photo.findMany.mockResolvedValue([a, b] as never);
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
    prisma.photo.findMany.mockResolvedValue([a, b] as never);
    identicalCopies.findRemovedImages.mockResolvedValue(new Map([[hashA, "report-1"]]));
    identicalCopies.removeCopies.mockResolvedValue(["linked-1"]);

    await expect(service.runBackfill(now)).resolves.toEqual({ hashed: 2, failed: 0, removedImageMatches: 1 });

    expect(identicalCopies.findRemovedImages).toHaveBeenCalledWith([hashA, hashB], now);
    expect(identicalCopies.removeCopies).toHaveBeenCalledWith(["report-1"], now);
    // The linked reports' evidence copies go, as with any removed intimate image.
    expect(evidence.discardImages).toHaveBeenCalledWith(["linked-1"], now);
  });

  it("does not count a photo deleted or hashed elsewhere between the scan and the update as hashed", async () => {
    prisma.photo.findMany.mockResolvedValue([a, b] as never);
    // b is gone, or a confirm wrote its hash first: the null-hash guard matches nothing.
    prisma.photo.updateMany.mockImplementation((({ where }: { where: { id: string } }) =>
      Promise.resolve({ count: where.id === b.id ? 0 : 1 })) as never);

    const result = await service.runBackfill(now);

    expect(result.hashed).toBe(1);
  });

  it("keeps the hashes it wrote when the removed-image lookup then fails, and rethrows", async () => {
    prisma.photo.findMany.mockResolvedValue([a, b] as never);
    const lookupFailure = new Error("db down");
    identicalCopies.findRemovedImages.mockRejectedValue(lookupFailure);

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
      identicalCopies.findRemovedImages.mock.invocationCallOrder[0],
    );
    expect(identicalCopies.removeCopies).not.toHaveBeenCalled();
    expect(evidence.discardImages).not.toHaveBeenCalled();
  });

  // Known bug BUG-033: the backfill writes the hash of a photo confirmed without one but never looks for the uploader's earlier copy, so both stay READY. Decision: EV-387. Flip to it() or delete once decided.
  it.failing(
    "leaves one READY copy when the hash it writes matches the uploader's earlier photo in the event",
    async () => {
      const uploaderId = "11111111-1111-4111-8111-111111111111";
      const eventId = "66666666-6666-4666-8666-666666666666";
      const row = (photo: typeof a, sha256: string | null, createdAt: string) => ({
        ...photo,
        eventId,
        addedById: uploaderId,
        status: "READY",
        sha256,
        createdAt: new Date(createdAt),
        updatedAt: new Date(createdAt),
      });
      // a was confirmed with its hash; b, the same bytes, was confirmed later while the hash read timed out.
      let table = [row(a, hashA, "2027-01-10T10:00:00.000Z"), row(b, null, "2027-01-10T11:00:00.000Z")];
      s3Service.sha256OfObject.mockResolvedValue(hashA);
      // Every photo read and write is served from the table, applying its where as Postgres would.
      const matching = (where: object | undefined) => (candidate: (typeof table)[number]) =>
        !where || Boolean(prismaQuery(where as never)(candidate as never));
      prisma.photo.findMany.mockImplementation((({ where }: { where?: object }) =>
        Promise.resolve(table.filter(matching(where)))) as never);
      prisma.photo.updateMany.mockImplementation((({ where, data }: { where?: object; data: object }) => {
        const hits = table.filter(matching(where));
        table = table.map((candidate) => (hits.includes(candidate) ? { ...candidate, ...data } : candidate));
        return Promise.resolve({ count: hits.length });
      }) as never);
      prisma.photo.deleteMany.mockImplementation((({ where }: { where?: object }) => {
        const before = table.length;
        table = table.filter((candidate) => !matching(where)(candidate));
        return Promise.resolve({ count: before - table.length });
      }) as never);
      prisma.$transaction.mockImplementation(((fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)) as never);

      await service.runBackfill(now);

      expect(table.filter((candidate) => candidate.status === "READY" && candidate.sha256 === hashA)).toHaveLength(1);
    },
  );
});
