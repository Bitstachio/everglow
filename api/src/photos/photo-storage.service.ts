import { Injectable } from "@nestjs/common";
import { ApiException } from "src/common/errors/api.exception";
import { Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { Lines } from "src/common/utils/async.utils";
import { EventPlanService, PlannedEvent } from "src/plans/event-plan.service";
import { countRefusal } from "src/plans/limit-refusals";
import { lockForTransaction } from "src/prisma/advisory-lock";
import { isTransactionTimeout, isUniqueConstraintViolation, isWriteConflict } from "src/prisma/prisma.errors";
import { PrismaService } from "src/prisma/prisma.service";
import {
  keepUploadKeys,
  photoRow,
  reservedEarlier,
  UploadReservation,
  UploadReservationRow,
} from "./photo-request-key";
import { STORAGE_RESERVATION_MAX_WAIT_MS, UPLOAD_URL_TTL_SECONDS } from "./photos.constants";

@Injectable()
export class PhotoStorageService {
  private readonly lines = new Lines();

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
   * The transaction first takes the gallery's lock, so reservations for one
   * gallery run one after the other: each sees what the one before it took, and
   * people adding photos at the same moment wait their turn instead of being
   * refused. Only a wait that lasts too long ends as 409. They wait before they
   * take a database connection, so one busy gallery uses one connection of this
   * instance and the other events don't notice. The lock is for the other
   * instances. Presigned URLs should be minted only after this resolves, so no
   * transaction is held open across S3 calls.
   */
  async reserveUploadBytes(event: PlannedEvent, rows: UploadReservationRow[]): Promise<UploadReservation[]> {
    this.eventPlanService.assertGalleryOpen(event);

    const latestStart = Date.now() + STORAGE_RESERVATION_MAX_WAIT_MS;
    const reserveOnce = async () => {
      const maxWait = latestStart - Date.now();
      if (maxWait <= 0) throw this.waitedTooLong(event);
      return this.prisma.$transaction((tx) => this.reserve(tx, event, rows), { maxWait });
    };
    return this.lines.inTurn(event.id, async () => {
      try {
        return await reserveOnce().catch((error: unknown) => {
          // Deleting the event takes its locks in another order, and Postgres ended this side of the deadlock. The
          // second try finds the event gone, or goes through.
          if (isWriteConflict(error)) return reserveOnce();
          throw error;
        });
      } catch (error) {
        if (isTransactionTimeout(error)) throw this.waitedTooLong(event);
        // Two requests used one key at the same moment for different events, which don't wait for each other.
        if (isUniqueConstraintViolation(error)) throw new ApiException("UPLOAD_REQUEST_KEY_USED");
        countRefusal(this.prisma, this.logger, error, event.id);
        throw error;
      }
    });
  }

  private async reserve(
    tx: Prisma.TransactionClient,
    event: PlannedEvent,
    rows: UploadReservationRow[],
  ): Promise<UploadReservation[]> {
    await lockForTransaction(tx, `event-plan:storage:${event.id}`);
    const earlier = await reservedEarlier(tx, rows);
    const added = rows.filter((row) => !earlier.has(row.requestKey ?? ""));
    // A gallery the earlier request filled still answers its repeat.
    if (added.length > 0) {
      const addedBytes = added.reduce((sum, row) => sum + BigInt(row.sizeBytes), 0n);
      await this.eventPlanService.assertGalleryHasRoom(tx, event, addedBytes);
      await tx.photo.createMany({ data: added.map(photoRow) });
      await keepUploadKeys(tx, added);
    }
    return rows.map((row) => earlier.get(row.requestKey ?? "") ?? { ...row, urlSecondsLeft: UPLOAD_URL_TTL_SECONDS });
  }

  private waitedTooLong(event: PlannedEvent): ApiException {
    this.logger.warn(
      { event: ALERT_EVENTS.STORAGE_RESERVATION_CONFLICT, eventId: event.id },
      "Storage reservation waited too long for its turn",
    );
    return new ApiException("STORAGE_RESERVATION_CONFLICT");
  }
}
