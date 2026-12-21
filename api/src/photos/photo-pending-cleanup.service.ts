import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PhotoStatus } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { deleteObjectWithDerivatives } from "./photo-object-deletion";
import { EXPIRED_UPLOAD_SLOT_AGE_SECONDS } from "./photos.constants";

/** Slots past their upload URL's lifetime, each looked at once: released when S3 holds no object for them, kept when it does. */
export interface ExpiredSlotReleaseResult {
  scanned: number;
  released: number;
  retained: number;
  failed: number;
}

export interface PhotoPendingCleanupResult {
  scanned: number;
  deleted: number;
  failed: number;
  expired: ExpiredSlotReleaseResult;
}

@Injectable()
export class PhotoPendingCleanupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async cleanupStalePendingPhotos(): Promise<PhotoPendingCleanupResult> {
    const maxAgeHours = this.configService.getOrThrow<number>("photos.pendingCleanupMaxAgeHours");
    const batchSize = this.configService.getOrThrow<number>("photos.pendingCleanupBatchSize");
    const cutoff = new Date(Date.now() - maxAgeHours * 60 * 60 * 1000);

    const stalePhotos = await this.prisma.photo.findMany({
      where: { status: PhotoStatus.PENDING, createdAt: { lt: cutoff } },
      orderBy: { createdAt: "asc" },
      take: batchSize,
      select: { id: true, s3Key: true, eventId: true },
    });

    let deleted = 0;
    let failed = 0;

    for (const photo of stalePhotos) {
      let count: number;
      try {
        // Guarded on status and age, and before the object goes: a late confirm
        // that made the photo READY since the scan, or a repeated request that
        // renewed its URL (createdAt), keeps its row and its object. A slot the
        // uploader cancelled since is simply gone (count 0).
        ({ count } = await this.prisma.photo.deleteMany({
          where: { id: photo.id, status: PhotoStatus.PENDING, createdAt: { lt: cutoff } },
        }));
      } catch (error) {
        failed += 1;
        this.logger.error(
          { err: error as Error, event: "photo.pending_cleanup.failed", photoId: photo.id, eventId: photo.eventId },
          "Failed to clean up stale pending photo",
        );
        continue;
      }
      if (count === 0) continue;
      deleted += 1;

      try {
        // An object that landed but was never confirmed may still have been rendered.
        await deleteObjectWithDerivatives(this.s3Service, photo.s3Key);
      } catch (error) {
        this.logger.warn(
          {
            err: error as Error,
            event: "photo.pending_cleanup.object_left",
            photoId: photo.id,
            eventId: photo.eventId,
          },
          "Deleted a stale pending photo but not its object; the orphan reconciler removes it",
        );
      }
    }

    if (stalePhotos.length > 0) {
      this.logger.info(
        {
          event: "photo.pending_cleanup.completed",
          scanned: stalePhotos.length,
          deleted,
          failed,
          maxAgeHours,
          audit: true,
        },
        "Stale pending photo cleanup finished",
      );
    }

    const expired = await this.releaseExpiredEmptySlots(cutoff, batchSize);

    return { scanned: stalePhotos.length, deleted, failed, expired };
  }

  /**
   * A slot whose presigned URL has expired (plus grace for a PUT that was
   * already streaming) and whose key holds no object cannot complete: S3
   * accepts no new PUT for it and nothing is in flight. Those are the
   * abandoned-batch and expired-URL cases of #48, and they used to hold quota
   * for the whole stale cutoff while charging for bytes that exist nowhere.
   * Rows are checked youngest-last, and only up to the stale cutoff, which the
   * stale tier above owns.
   *
   * A slot whose object did land is left alone: the uploader may still confirm
   * it, and the stale tier takes it at the cutoff if they never do. The answer
   * is final, since no PUT can reach the key any more, so it is kept on the row
   * (`foundInS3At`) and S3 is asked once. Asking again would also let these
   * rows fill the batch, with empty slots waiting behind them.
   */
  private async releaseExpiredEmptySlots(staleCutoff: Date, batchSize: number): Promise<ExpiredSlotReleaseResult> {
    const expiredCutoff = new Date(Date.now() - EXPIRED_UPLOAD_SLOT_AGE_SECONDS * 1000);

    const candidates = await this.prisma.photo.findMany({
      where: {
        status: PhotoStatus.PENDING,
        foundInS3At: null,
        createdAt: { gte: staleCutoff, lt: expiredCutoff },
      },
      orderBy: { createdAt: "asc" },
      take: batchSize,
      select: { id: true, s3Key: true, eventId: true },
    });

    let released = 0;
    let retained = 0;
    let failed = 0;

    for (const photo of candidates) {
      try {
        const head = await this.s3Service.headObject(photo.s3Key);
        if (head.exists) {
          await this.prisma.photo.updateMany({
            where: { id: photo.id, status: PhotoStatus.PENDING },
            data: { foundInS3At: new Date() },
          });
          retained += 1;
          continue;
        }
        // Guarded on status and age: if a late PUT landed and a confirm verified
        // it between the head and here, the photo is READY and must survive, and
        // one whose URL a repeated request renewed meanwhile is in use again.
        const { count } = await this.prisma.photo.deleteMany({
          where: { id: photo.id, status: PhotoStatus.PENDING, createdAt: { lt: expiredCutoff } },
        });
        released += count;
      } catch (error) {
        failed += 1;
        this.logger.error(
          {
            err: error as Error,
            event: "photo.pending_cleanup.expired_failed",
            photoId: photo.id,
            eventId: photo.eventId,
          },
          "Failed to release expired upload slot",
        );
      }
    }

    if (candidates.length > 0) {
      this.logger.info(
        {
          event: "photo.pending_cleanup.expired_completed",
          scanned: candidates.length,
          released,
          retained,
          failed,
          expiredAfterSeconds: EXPIRED_UPLOAD_SLOT_AGE_SECONDS,
          audit: true,
        },
        "Expired upload slot release finished",
      );
    }

    return { scanned: candidates.length, released, retained, failed };
  }
}
