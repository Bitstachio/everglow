import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Photo, PhotoStatus } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { hashPhotoOriginals } from "./photo-hashing";

export interface PhotoHashBackfillResult {
  hashed: number;
  /** Images that couldn't be read; a later run tries again. */
  failed: number;
  /** Hashes that turned out to be of a removed intimate or child-safety image; what had them was removed. */
  removedImageMatches: number;
}

/** A cover or profile picture without a hash: its event's or profile's id, and its key. */
type UnhashedImage = { id: string; s3Key: string };

/**
 * Hashes READY photos that have no SHA-256 yet: those confirmed before
 * hashes were recorded, and those whose read failed at confirm
 * (docs/moderation.md §7). A batch per run, oldest untouched first. A photo
 * that turns out to be an identical copy of an intimate or child-safety image
 * the platform already removed is removed with it, as it would have been at
 * the time: under its own report, held and paging for child safety. Event
 * covers and profile pictures are hashed and matched the same way. A photo that
 * turns out to be a second copy of its uploader's own photo in the event
 * stays, and is logged (docs/uploads.md, "The same photo twice").
 */
@Injectable()
export class PhotoHashBackfillService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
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

    const imageHashes = await this.hashCoversAndAvatars(batchSize, result);

    const hashed = [...hashes.values(), ...imageHashes].filter((hash): hash is string => Boolean(hash));
    result.removedImageMatches = await this.evidenceService.removeKnownImages(hashed, now);
    await this.logCopiesKept(photos, hashes);

    if (result.failed > 0) {
      this.logger.warn(
        { event: "photo.hash_backfill.read_failed", failed: result.failed },
        "Some images could not be read for hashing; a later run retries them",
      );
    }
    return result;
  }

  /**
   * A batch of each, in random order, so ones that can never be read don't
   * hold up the rest. In SQL because of that order, and so that `updatedAt`,
   * which the app is sent, doesn't change for a hash. The key that was read is
   * part of the write: an image replaced meanwhile doesn't get this one's hash.
   */
  private async hashCoversAndAvatars(
    batchSize: number,
    result: PhotoHashBackfillResult,
  ): Promise<Array<string | null>> {
    const covers = await this.prisma.$queryRaw<UnhashedImage[]>`
      SELECT "id", "coverS3Key" AS "s3Key" FROM "Event"
      WHERE "coverS3Key" IS NOT NULL AND "coverSha256" IS NULL ORDER BY random() LIMIT ${batchSize}`;
    const avatars = await this.prisma.$queryRaw<UnhashedImage[]>`
      SELECT "id", "avatarS3Key" AS "s3Key" FROM "UserDetails"
      WHERE "avatarS3Key" IS NOT NULL AND "avatarSha256" IS NULL ORDER BY random() LIMIT ${batchSize}`;

    const hashes = await hashPhotoOriginals(this.s3Service, [...covers, ...avatars]);
    for (const { id, s3Key } of covers) {
      const sha256 = hashes.get(id);
      if (!sha256) result.failed += 1;
      else {
        result.hashed += await this.prisma.$executeRaw`
          UPDATE "Event" SET "coverSha256" = ${sha256} WHERE "id" = ${id}::uuid AND "coverS3Key" = ${s3Key}`;
      }
    }
    for (const { id, s3Key } of avatars) {
      const sha256 = hashes.get(id);
      if (!sha256) result.failed += 1;
      else {
        result.hashed += await this.prisma.$executeRaw`
          UPDATE "UserDetails" SET "avatarSha256" = ${sha256} WHERE "id" = ${id}::uuid AND "avatarS3Key" = ${s3Key}`;
      }
    }
    return [...hashes.values()];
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
