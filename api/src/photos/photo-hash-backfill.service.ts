import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Photo, PhotoStatus } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { hashPhotoOriginals } from "./photo-hashing";

export interface PhotoHashBackfillResult {
  hashed: number;
  /** Photos whose original couldn't be read; they go to the back of the queue. */
  failed: number;
  /** Hashes that turned out to be of a removed intimate or child-safety image; their photos were removed. */
  removedImageMatches: number;
}

/**
 * Hashes READY photos that have no SHA-256 yet: those confirmed before
 * hashes were recorded, and those whose read failed at confirm
 * (docs/moderation.md §7). A batch per run, oldest untouched first. A photo
 * that turns out to be an identical copy of an intimate or child-safety image
 * the platform already removed is removed with it, as it would have been at
 * the time: under its own report, held and paging for child safety. One that
 * turns out to be a second copy of its uploader's own photo in the event
 * stays, and is logged (docs/uploads.md, "The same photo twice").
 */
@Injectable()
export class PhotoHashBackfillService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
    private readonly identicalCopiesService: IdenticalCopiesService,
    private readonly evidenceService: EvidenceService,
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async runBackfill(now: Date = new Date()): Promise<PhotoHashBackfillResult> {
    const batchSize = this.configService.getOrThrow<number>("photos.hashBackfillBatchSize");
    const result: PhotoHashBackfillResult = { hashed: 0, failed: 0, removedImageMatches: 0 };

    const photos = await this.prisma.photo.findMany({
      where: { status: PhotoStatus.READY, sha256: null },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: batchSize,
      select: { id: true, s3Key: true, eventId: true, addedById: true },
    });
    if (photos.length === 0) return result;

    const hashes = await hashPhotoOriginals(this.s3Service, photos);
    for (const photo of photos) {
      const sha256 = hashes.get(photo.id);
      if (!sha256) result.failed += 1;
      // A failed read only touches updatedAt, which moves the photo behind
      // the rest of the queue instead of blocking every later run.
      const { count } = await this.prisma.photo.updateMany({
        where: { id: photo.id, sha256: null },
        data: sha256 ? { sha256 } : { updatedAt: now },
      });
      // 0 when the photo was deleted, or a confirm hashed it, since the scan.
      if (sha256) result.hashed += count;
    }

    const hashed = [...hashes.values()].filter((hash): hash is string => Boolean(hash));
    const removed = await this.identicalCopiesService.findRemovedImages(hashed, now);
    result.removedImageMatches = removed.size;
    if (removed.size > 0) {
      const closed = await this.identicalCopiesService.removeCopies([...new Set(removed.values())], now);
      await this.evidenceService.discardImages(closed, now);
    }
    await this.logCopiesKept(photos, hashes);

    if (result.failed > 0) {
      this.logger.warn(
        { event: "photo.hash_backfill.read_failed", failed: result.failed },
        "Some photos could not be read for hashing; a later run retries them",
      );
    }
    return result;
  }

  /**
   * Says when a photo hashed just now has the same bytes as another photo its
   * uploader has in the event. Confirm would have refused the second one as a
   * DUPLICATE, but couldn't hash one of them. Both stay: people have seen
   * them, and may have reported them, so a job doesn't pick one to delete.
   */
  private async logCopiesKept(
    photos: Pick<Photo, "id" | "eventId" | "addedById">[],
    hashes: Map<string, string | null>,
  ): Promise<void> {
    const keyOf = (eventId: string, addedById: string | null, sha256: string | null) =>
      `${eventId}:${addedById}:${sha256}`;
    // A photo whose uploader's account is gone is nobody's second copy.
    const hashed = photos.filter((photo) => photo.addedById && hashes.get(photo.id));
    if (hashed.length === 0) return;

    // One query for the batch, found by the index on sha256. Filtering each column
    // on its own lets through mixes of the batch's values; the keys below don't.
    const sameBytes = await this.prisma.photo.findMany({
      where: {
        sha256: { in: [...new Set(hashed.map((photo) => hashes.get(photo.id)!))] },
        eventId: { in: [...new Set(hashed.map((photo) => photo.eventId))] },
        addedById: { in: [...new Set(hashed.map((photo) => photo.addedById!))] },
        status: PhotoStatus.READY,
      },
      select: { id: true, eventId: true, addedById: true, sha256: true },
    });
    const sets = new Map<string, string[]>(
      hashed.map((photo) => [keyOf(photo.eventId, photo.addedById, hashes.get(photo.id)!), []]),
    );
    for (const photo of sameBytes) sets.get(keyOf(photo.eventId, photo.addedById, photo.sha256))?.push(photo.id);

    const copies = [...sets.values()].filter((photoIds) => photoIds.length > 1);
    if (copies.length === 0) return;
    this.logger.info(
      { event: "photo.hash_backfill.copies_kept", sets: copies.length, photoIds: copies.flat() },
      "Photos hashed late have the same bytes as another photo of their uploader in the event; all of them stay",
    );
  }
}
