import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { PinoLogger } from "nestjs-pino";
import { ApiException } from "src/common/errors/api.exception";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { type PhotoPurgeContext, PhotoPurgeService } from "src/photos/photo-purge.service";
import { PHOTO_HASH_TIMEOUT_MS } from "src/photos/photos.constants";
import { presignedUrlExpiresAt, S3Service } from "src/sdk/aws/s3/s3.service";
import {
  buildImageS3Key,
  IMAGE_DOWNLOAD_URL_TTL_SECONDS,
  IMAGE_UPLOAD_CONFIRM_WINDOW_SECONDS,
  IMAGE_UPLOAD_URL_TTL_SECONDS,
  isAllowedImageContentType,
  isAllowedImageSize,
} from "./images.constants";

/** Where an image lives: `{prefix}{ownerId}/{uploadId}`. The owner is whatever entity the feature scopes keys by. */
export interface ImageUploadTarget {
  /** S3 key prefix of the image type, ending with "/" (e.g. `avatars/`). */
  prefix: string;
  /** Id of the entity the image belongs to; always taken from the server side, never from the client. */
  ownerId: string;
}

export interface ImageFile {
  contentType: string;
  sizeBytes: number;
}

export interface ImageUpload {
  uploadId: string;
  uploadUrl: string;
  /** When `uploadUrl` stops being accepted; the client requests a new one after this. */
  expiresAt: Date;
}

/** What the row says about its image. */
export interface StoredImage {
  key: string;
  /** Hex SHA-256 of the bytes; null when they could not be read, and the hash backfill reads them later. */
  sha256: string | null;
}

/** The columns that reference the image, as the feature that owns the row sees them. */
export interface ImageSlot {
  /** Key the row references now; null when no image is set. */
  currentKey: string | null;
  /** Writes the new image's key and hash to the row, together; null clears both. */
  save(image: StoredImage | null): Promise<void>;
  /** The log line of the delete that follows a replaced or removed image: its event name and whose image it was. */
  purge: PhotoPurgeContext;
}

/**
 * Single-image uploads (avatar, cover) for any entity: presigned PUT, verify,
 * replace, remove, presigned GET. See docs/image-uploads.md.
 *
 * Stateless on purpose. Nothing is stored at mint time: the key is derived
 * from the target and the upload id, so confirm re-derives it on the server
 * and a client can only ever name objects under its own owner id. The row is
 * written by the calling feature through `ImageSlot`; this service knows no
 * table.
 */
@Injectable()
export class ImageUploadService {
  constructor(
    private readonly s3Service: S3Service,
    private readonly evidenceService: EvidenceService,
    private readonly identicalCopiesService: IdenticalCopiesService,
    private readonly photoPurgeService: PhotoPurgeService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /** Mints a PUT URL bound to the declared type and size, so S3 refuses any other body. */
  async createUpload(target: ImageUploadTarget, file: ImageFile): Promise<ImageUpload> {
    // DTOs validate the same bounds at the HTTP edge; this keeps the policy
    // with the module for callers that do not come through one.
    if (!isAllowedImageContentType(file.contentType)) {
      throw new ApiException("IMAGE_UNSUPPORTED_CONTENT_TYPE", { contentType: file.contentType });
    }
    if (!isAllowedImageSize(file.sizeBytes)) {
      throw new ApiException("IMAGE_INVALID_SIZE", { sizeBytes: file.sizeBytes });
    }

    const uploadId = randomUUID();
    const expiresAt = presignedUrlExpiresAt(IMAGE_UPLOAD_URL_TTL_SECONDS);
    const uploadUrl = await this.s3Service.getPresignedUploadUrl({
      key: buildImageS3Key(target.prefix, target.ownerId, uploadId),
      contentType: file.contentType,
      contentLength: file.sizeBytes,
      expiresInSeconds: IMAGE_UPLOAD_URL_TTL_SECONDS,
    });

    return { uploadId, uploadUrl, expiresAt };
  }

  /**
   * Verifies the uploaded object and makes it the slot's image, returning its
   * key. Idempotent: confirming the upload the slot already references is a
   * no-op, so a retried confirm never deletes the image it just set. The bytes
   * of an image the platform removed are refused (docs/moderation.md §7).
   *
   * Row before object, as in a photo delete: a report is saved with the image
   * the row names (ReportsService.isAsRead), so once the row has moved on every
   * report about the previous image is there to be found, and its copy is made
   * before the object goes. A failed row write leaves the previous image as it
   * was, for the same request to be sent again.
   */
  async confirmUpload(target: ImageUploadTarget, uploadId: string, slot: ImageSlot): Promise<string> {
    const key = buildImageS3Key(target.prefix, target.ownerId, uploadId);
    if (key === slot.currentKey) return key;

    await this.verifyUploadedObject(key, uploadId);
    const sha256 = await this.hashUploadedObject(key, uploadId);
    if (sha256) await this.refuseRemovedImage(key, uploadId, sha256);

    await slot.save({ key, sha256 });
    if (slot.currentKey) await this.purgeReplacedObject(slot.currentKey, slot);
    // A removal between the check above and the save looked for copies before
    // this was one. Asked again now, one of the two always catches it.
    if (sha256) await this.evidenceService.removeKnownImages([sha256]);

    return key;
  }

  /** Clears the row, then deletes its object. False when there was nothing to remove. */
  async remove(slot: ImageSlot): Promise<boolean> {
    if (!slot.currentKey) return false;

    await slot.save(null);
    await this.purgeReplacedObject(slot.currentKey, slot);

    return true;
  }

  /**
   * A reported image is copied to evidence before it goes. If the copy fails
   * the original stays for the evidence job. What S3 refuses to delete is left
   * to the orphan reconciler, so this never fails the request.
   */
  private async purgeReplacedObject(key: string, { purge }: ImageSlot): Promise<void> {
    await this.photoPurgeService.purgeObjects([key], purge);
  }

  /** A short-lived GET URL, or null for an unset image. Signing is local work, so per-row calls are fine. */
  async getDownloadUrl(key: string | null | undefined): Promise<string | null> {
    if (!key) return null;

    return this.s3Service.getPresignedDownloadUrl({ key, expiresInSeconds: IMAGE_DOWNLOAD_URL_TTL_SECONDS });
  }

  /**
   * The PUT URL already bound the declared type and size; this re-checks what
   * actually landed against the module's own limits, since nothing was stored
   * at mint time to compare with. A verdict other than "fine" is final: the
   * object is discarded and the client starts over with a new upload URL.
   */
  private async verifyUploadedObject(key: string, uploadId: string): Promise<void> {
    const head = await this.s3Service.headObject(key);
    if (!head.exists) {
      throw new ApiException("IMAGE_UPLOAD_NOT_FOUND", { uploadId });
    }

    // Past the window the orphan reconciler may be deleting this very object,
    // so it must not become referenced any more.
    const confirmableSince = Date.now() - IMAGE_UPLOAD_CONFIRM_WINDOW_SECONDS * 1000;
    if (!head.lastModified || head.lastModified.getTime() < confirmableSince) {
      await this.discardRejectedObject(key, uploadId);
      throw new ApiException("IMAGE_UPLOAD_EXPIRED", { uploadId });
    }

    // The app sends the file as it is, so a stored encoding is not from it.
    if (
      !isAllowedImageContentType(head.contentType) ||
      !isAllowedImageSize(head.sizeBytes) ||
      head.contentEncoding !== undefined
    ) {
      await this.discardRejectedObject(key, uploadId);
      throw new ApiException("IMAGE_UPLOAD_REJECTED", { uploadId });
    }
  }

  /** The hash of what was uploaded. A failed read never blocks the confirm: the hash backfill tries again. */
  private async hashUploadedObject(key: string, uploadId: string): Promise<string | null> {
    try {
      return await this.s3Service.sha256OfObject(key, { timeoutMs: PHOTO_HASH_TIMEOUT_MS });
    } catch {
      this.logger.warn(
        { event: "image.hash_failed", uploadId },
        "Confirmed image could not be hashed; the hash backfill will hash it",
      );
      return null;
    }
  }

  /** The same 422 as for an event photo, whatever the image was removed for, so the answer never says which. */
  private async refuseRemovedImage(key: string, uploadId: string, sha256: string): Promise<void> {
    const removed = await this.identicalCopiesService.findRemovedImages([sha256]);
    if (removed.size === 0) return;

    await this.discardRejectedObject(key, uploadId);
    this.logger.info(
      { event: "image.upload_refused.removed_image", uploadId, audit: true },
      "Image upload refused: it matches a removed image",
    );
    throw new ApiException("PHOTO_REJECTED_MATCHES_REMOVED_IMAGE");
  }

  // The rejection is what the client needs to hear; an object that cannot be
  // deleted right now is an orphan for the reconciler.
  private async discardRejectedObject(key: string, uploadId: string): Promise<void> {
    try {
      await this.s3Service.deleteObject(key);
    } catch {
      this.logger.warn(
        { event: "image.upload_rejected.object_retained", uploadId },
        "Rejected image upload could not be deleted from S3; the orphan reconciler will reclaim it",
      );
    }
  }
}
