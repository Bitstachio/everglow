import { Injectable } from "@nestjs/common";
import { ApiException } from "src/common/errors/api.exception";
import { Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { jitteredLinearBackoffMs, sleep } from "src/common/utils/async.utils";
import { EventPlanService, PlannedEvent } from "src/plans/event-plan.service";
import { countRefusal } from "src/plans/limit-refusals";
import { isSerializationFailure } from "src/prisma/prisma.errors";
import { PrismaService } from "src/prisma/prisma.service";
import {
  keepUploadKeys,
  photoRow,
  reservedEarlier,
  UploadReservation,
  UploadReservationRow,
} from "./photo-upload-request";
import {
  STORAGE_RESERVATION_MAX_ATTEMPTS,
  STORAGE_RESERVATION_RETRY_DELAY_MS,
  UPLOAD_URL_TTL_SECONDS,
} from "./photos.constants";

@Injectable()
export class PhotoStorageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventPlanService: EventPlanService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Atomically checks the event's gallery has room and inserts the given
   * PENDING rows (docs/event-quotas.md: the gallery storage of the event's
   * plan). Returns the photo to upload each row's file to, in order: the row
   * itself, or the photo an earlier request with its key reserved.
   *
   * The usage query and the insert run in one Serializable transaction, so
   * overlapping reservations for the same gallery cannot all slip under the
   * limit: Postgres commits one and aborts the others with a serialization
   * failure. Losers retry (re-reading usage each time) and finally surface as
   * 409. Presigned URLs should be minted only after this resolves, so no
   * transaction is held open across S3 calls.
   */
  async reserveUploadBytes(event: PlannedEvent, rows: UploadReservationRow[]): Promise<UploadReservation[]> {
    this.eventPlanService.assertGalleryOpen(event);

    for (let attempt = 1; attempt <= STORAGE_RESERVATION_MAX_ATTEMPTS; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const earlier = await reservedEarlier(tx, rows);
            const added = rows.filter((row) => !earlier.has(row.requestKey ?? ""));
            // A gallery the earlier request filled still answers its repeat.
            if (added.length > 0) {
              const addedBytes = added.reduce((sum, row) => sum + BigInt(row.sizeBytes), 0n);
              await this.eventPlanService.assertGalleryHasRoom(tx, event, addedBytes);
              await tx.photo.createMany({ data: added.map(photoRow) });
              await keepUploadKeys(tx, added);
            }
            return rows.map(
              (row) => earlier.get(row.requestKey ?? "") ?? { ...row, urlSecondsLeft: UPLOAD_URL_TTL_SECONDS },
            );
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (!isSerializationFailure(error)) {
          countRefusal(this.prisma, this.logger, error, event.id);
          throw error;
        }

        const willRetry = attempt < STORAGE_RESERVATION_MAX_ATTEMPTS;
        this.logger.warn(
          {
            event: ALERT_EVENTS.STORAGE_RESERVATION_CONFLICT,
            eventId: event.id,
            attempt,
            maxAttempts: STORAGE_RESERVATION_MAX_ATTEMPTS,
            willRetry,
          },
          "Storage reservation lost a serialization conflict",
        );
        if (willRetry) await sleep(jitteredLinearBackoffMs(attempt, STORAGE_RESERVATION_RETRY_DELAY_MS));
      }
    }
    throw new ApiException("STORAGE_RESERVATION_CONFLICT");
  }
}
