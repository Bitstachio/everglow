import { setTimeout } from "node:timers/promises";
import { Injectable } from "@nestjs/common";
import { PinoLogger } from "nestjs-pino";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { withPhotoDerivativeS3Keys } from "./photos.constants";

/** The pauses before S3 is asked again for what it refused. */
const REFUSED_KEY_PAUSES_MS = [200, 800];

export interface PhotoPurgeResult {
  requested: number;
  deleted: number;
  failed: number;
  /** Reported objects kept because their evidence copy failed (docs/moderation.md §7). */
  retained: number;
  /** Thumbnails and display copies S3 refused to delete; not counted in `failed`. */
  derivativesFailed: number;
  /** The given keys that were not deleted and are not retained: what a caller that keeps a record may retry. */
  failedKeys: string[];
}

export interface PhotoPurgeContext {
  /** Dotted event name for the log line, e.g. `event.photos.purged`. */
  event: string;
  /**
   * Whatever ids identify this purge, named by the caller: an event delete has
   * an eventId and a callerId, an account delete has the deleted userId and no
   * caller at all when the reconciler drives it.
   */
  [key: string]: unknown;
}

/**
 * Removes the S3 objects behind photo rows that are already gone.
 *
 * Best effort by design: the rows were deleted first, so from the user's side
 * the photos are already gone and their quota already released, and the only
 * thing at stake here is storage cost. A key that cannot be deleted now is an
 * orphan, which is exactly what the daily reconciler (§11) reclaims, so this
 * never throws; it reports and logs what it could not do.
 *
 * A reported object is copied to evidence first (EvidenceService). One whose
 * copy fails is not deleted: the evidence job retries the copy.
 *
 * Each photo original goes with its derived copies in the same batch; a
 * retained original keeps them. The counts are about the keys the caller passed.
 */
@Injectable()
export class PhotoPurgeService {
  constructor(
    private readonly s3Service: S3Service,
    private readonly evidenceService: EvidenceService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async purgeObjects(keys: string[], context: PhotoPurgeContext): Promise<PhotoPurgeResult> {
    const result: PhotoPurgeResult = {
      requested: keys.length,
      deleted: 0,
      failed: 0,
      retained: 0,
      derivativesFailed: 0,
      failedKeys: [],
    };
    if (keys.length === 0) return result;

    const { deletable, retained } = await this.evidenceService.preserveBeforeDelete(keys);
    result.retained = retained.length;

    if (deletable.length > 0) {
      try {
        const refused = new Set(await this.deleteObjects(deletable));
        result.failedKeys = deletable.filter((key) => refused.has(key));
        result.failed = result.failedKeys.length;
        result.deleted = deletable.length - result.failed;
        result.derivativesFailed = refused.size - result.failed;
      } catch {
        // S3Service has logged the transport failure; nothing in this batch was deleted.
        result.failed = deletable.length;
        result.failedKeys = deletable;
      }
    }

    // Counts only: the keys stay out of the log line.
    const summary = {
      ...context,
      requested: result.requested,
      deleted: result.deleted,
      failed: result.failed,
      retained: result.retained,
      derivativesFailed: result.derivativesFailed,
      audit: true,
    };
    if (result.failed > 0 || result.derivativesFailed > 0) {
      this.logger.error(summary, "Some photo objects could not be purged; the orphan reconciler will retry them");
    } else {
      this.logger.info(summary, "Photo objects purged");
    }

    return result;
  }

  /**
   * Deletes the objects with their derived copies, and returns the keys S3
   * refused, each tried again shortly after. A request that fails as a whole
   * throws: the S3 client has repeated that one already (s3.timeouts.ts).
   */
  private async deleteObjects(keys: string[]): Promise<string[]> {
    let { failed } = await this.s3Service.deleteObjects(withPhotoDerivativeS3Keys(keys));
    for (const pauseMs of REFUSED_KEY_PAUSES_MS) {
      if (failed.length === 0) break;
      await setTimeout(pauseMs);
      ({ failed } = await this.s3Service.deleteObjects(failed.map(({ key }) => key)));
    }
    return failed.map(({ key }) => key);
  }
}
