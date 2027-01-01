import { randomUUID } from "node:crypto";
import { subject } from "@casl/ability";
import { accessibleBy } from "@casl/prisma";
import { Injectable, NotFoundException } from "@nestjs/common";
import { Photo, PhotoStatus, Prisma, ReportActorRole, ReportEscalation } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { AbilityFactory } from "src/casl/ability.factory";
import { authorize } from "src/casl/authorize";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { ApiException } from "src/common/errors/api.exception";
import { DEFAULT_PAGE_SIZE } from "src/common/pagination/pagination.constants";
import { KEYSET_ORDER_BY, KeysetPage, keysetAfter, toKeysetPage } from "src/common/pagination/keyset-cursor";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { EventForPhotoVisibility, eventForPhotoVisibilityInclude } from "src/moderation/moderation.types";
import { assertNotHeldByPlatform, lockEventState } from "src/moderation/pending-moderation";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import {
  closeReportsOnDeletedPhotos,
  type DeletedTargetReports,
  lockEventReports,
} from "src/moderation/report-closure";
import { logEscalations } from "src/moderation/report-escalation";
import { GALLERY_STATES, galleryStateOf } from "src/plans/plans.constants";
import { isForeignKeyViolation } from "src/prisma/prisma.errors";
import { PrismaService } from "src/prisma/prisma.service";
import { presignedUrlExpiresAt, S3Service } from "src/sdk/aws/s3/s3.service";
import { UploadFileDto } from "./dto/create-upload-urls.dto";
import { ListPhotosQueryDto } from "./dto/list-photos-query.dto";
import { PhotoWithUrl } from "./mappers/photo.mapper";
import { settleCopiesInTheEvent } from "./photo-copies";
import { hashPhotoOriginals } from "./photo-hashing";
import { deleteObjectWithDerivatives } from "./photo-object-deletion";
import { PhotoStorageService } from "./photo-storage.service";
import { PHOTO_ACTIONS, PHOTO_SUBJECT } from "./photos.abilities";
import {
  buildPhotoDerivativeS3Keys,
  buildPhotoS3Key,
  CONFIRM_PHOTO_STATUSES,
  ConfirmPhotoStatus,
  DOWNLOAD_URL_TTL_SECONDS,
  PHOTO_DELETE_LOCK_TIMEOUT_MS,
} from "./photos.constants";

export interface UploadSlot {
  photoId: string;
  uploadUrl: string;
  /** When `uploadUrl` stops being accepted; the client mints a new slot after this. */
  expiresAt: Date;
}

export interface ConfirmResult {
  photoId: string;
  status: ConfirmPhotoStatus;
  /** With DUPLICATE only: the caller's photo in the event that has the same bytes, when they can open it. */
  existingPhotoId?: string;
}

export type PhotoPage = KeysetPage<PhotoWithUrl>;

@Injectable()
export class PhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilityFactory: AbilityFactory,
    private readonly s3Service: S3Service,
    private readonly photoStorageService: PhotoStorageService,
    private readonly photoVisibilityService: PhotoVisibilityService,
    private readonly evidenceService: EvidenceService,
    private readonly identicalCopiesService: IdenticalCopiesService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /** Loads the event with the caller's access rows and its member count, or 404s. */
  private async findEventForCaller(eventId: string, callerId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: eventForPhotoVisibilityInclude(callerId),
    });
    if (!event) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));
    return event;
  }

  async createUploadSlots(eventId: string, callerId: string, files: UploadFileDto[]): Promise<UploadSlot[]> {
    const event = await this.findEventForCaller(eventId, callerId);

    // Check if the caller is authorized to upload photos to the event.
    const ability = await this.abilityFactory.createForCaller(callerId);
    // The photo does not exist yet, so authorize against a prospective row.
    const prospectivePhoto = subject(PHOTO_SUBJECT, { eventId, addedById: callerId, event } as unknown as Photo);
    authorize(ability, PHOTO_ACTIONS.CREATE, prospectivePhoto, {
      isMember: event.eventAccesses.length > 0,
      refusal: "VIEWER_CANNOT_UPLOAD",
    });
    // No new photos in a suspended event, nor while the platform reviews one.
    // Slots minted before can still be confirmed.
    assertNotHeldByPlatform(event);

    // Build a PENDING row per file up front: the S3 key embeds the photo id.
    const rows = files.map((file) => {
      const photoId = randomUUID();
      return {
        id: photoId,
        eventId,
        addedById: callerId,
        s3Key: buildPhotoS3Key(eventId, photoId),
        contentType: file.contentType,
        sizeBytes: file.sizeBytes,
        status: PhotoStatus.PENDING,
        requestKey: file.requestKey,
      };
    });
    // Quota check and insert run under the gallery's lock, so concurrent batches
    // cannot both slip under the cap. A file asked for before comes back as the
    // photo reserved then, not as its new row.
    const reservations = await this.photoStorageService.reserveUploadBytes(event, rows).catch((error: unknown) => {
      // The event was deleted since the read above.
      if (!isForeignKeyViolation(error)) throw error;
      throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));
    });
    const repeated = reservations.filter(({ id }, index) => id !== rows[index].id).length;
    if (repeated > 0) {
      this.logger.info(
        { event: "photo.upload_slots.repeated", eventId, callerId, repeated, requested: rows.length },
        "Upload slots asked for again",
      );
    }

    // Presign only once the reservation has committed: no transaction is held
    // open across S3 calls, and a rejected batch mints no URLs. The URL binds
    // the declared type and size, so S3 refuses a body that differs from them.
    try {
      return await Promise.all(
        reservations.map(async ({ id, s3Key, contentType, sizeBytes, urlSecondsLeft }) => ({
          photoId: id,
          expiresAt: presignedUrlExpiresAt(urlSecondsLeft),
          uploadUrl: await this.s3Service.getPresignedUploadUrl({
            key: s3Key,
            contentType,
            contentLength: sizeBytes,
            expiresInSeconds: urlSecondsLeft,
          }),
        })),
      );
    } catch (error) {
      // No URL reached the client, so nothing can ever land on these keys.
      // Release the rows now instead of letting them hold quota until the
      // stale-PENDING sweeper gets to them. Photos an earlier request reserved
      // stay: its answer may have arrived.
      await this.releaseSlots(
        rows.map((row) => row.id),
        { event: ALERT_EVENTS.UPLOAD_SLOTS_PRESIGN_FAILED, eventId, callerId },
      );
      throw error;
    }
  }

  /**
   * Deletes PENDING rows whose upload can no longer complete, returning their
   * quota. Only PENDING rows are touched, so a concurrent confirm that has
   * just verified one of them keeps its photo. Failure is logged rather than
   * thrown: the sweeper reclaims whatever is left, and the caller's own error
   * (if any) is the one worth surfacing.
   */
  private async releaseSlots(
    photoIds: string[],
    context: { event: string; eventId: string; callerId: string; [key: string]: unknown },
  ): Promise<number> {
    if (photoIds.length === 0) return 0;

    try {
      const { count } = await this.prisma.photo.deleteMany({
        where: { id: { in: photoIds }, status: PhotoStatus.PENDING },
      });
      this.logger.info({ ...context, released: count, audit: true }, "Upload slots released");
      return count;
    } catch (error) {
      this.logger.error(
        { err: error as Error, ...context, photoIds },
        "Failed to release upload slots; the stale-PENDING sweeper will reclaim them",
      );
      return 0;
    }
  }

  async confirmUploads(eventId: string, callerId: string, photoIds: string[]): Promise<ConfirmResult[]> {
    const event = await this.findEventForCaller(eventId, callerId);

    // Confirming is part of the upload flow, so it requires the same permission as minting upload slots.
    const ability = await this.abilityFactory.createForCaller(callerId);
    const prospectivePhoto = subject(PHOTO_SUBJECT, { eventId, addedById: callerId, event } as unknown as Photo);
    authorize(ability, PHOTO_ACTIONS.CREATE, prospectivePhoto, {
      isMember: event.eventAccesses.length > 0,
      refusal: "VIEWER_CANNOT_UPLOAD",
    });

    const uniqueIds = [...new Set(photoIds)];
    // Only the caller's own slots: a photoId minted for someone else is not
    // theirs to confirm, and since a rejected slot is released below, it must
    // not be theirs to release either.
    const photos = await this.prisma.photo.findMany({
      where: { id: { in: uniqueIds }, eventId, addedById: callerId },
    });
    const photosById = new Map(photos.map((photo) => [photo.id, photo]));

    const verified: Photo[] = [];
    const missingIds: string[] = [];
    const mismatched: Photo[] = [];
    const results = await Promise.all(
      uniqueIds.map(async (photoId): Promise<ConfirmResult> => {
        const photo = photosById.get(photoId);
        if (!photo) return { photoId, status: CONFIRM_PHOTO_STATUSES.NOT_FOUND };
        // Idempotent: re-confirming an already verified photo is a no-op.
        if (photo.status === PhotoStatus.READY) return { photoId, status: CONFIRM_PHOTO_STATUSES.READY };

        // Verify the photo exists and matches the metadata.
        const head = await this.s3Service.headObject(photo.s3Key);
        if (!head.exists) {
          missingIds.push(photoId);
          return { photoId, status: CONFIRM_PHOTO_STATUSES.MISSING };
        }
        // The app sends the file as it is, so a stored encoding is not from it.
        if (
          head.contentType !== photo.contentType ||
          head.sizeBytes !== photo.sizeBytes ||
          head.contentEncoding !== undefined
        ) {
          mismatched.push(photo);
          return { photoId, status: CONFIRM_PHOTO_STATUSES.MISMATCHED };
        }

        verified.push(photo);
        return { photoId, status: CONFIRM_PHOTO_STATUSES.READY };
      }),
    );

    if (verified.length > 0) {
      // Each original is read once and hashed, so identical copies of a
      // removed intimate or child-safety image can be found and refused (docs/moderation.md §7).
      const hashes = await hashPhotoOriginals(this.s3Service, verified);
      await this.refuseRemovedImages(eventId, callerId, verified, hashes);

      // One update per photo, since each carries its own hash; together, so a
      // batch flips READY as one. A second copy of a photo the caller already
      // has in the event is not flipped: its slot is released in the same
      // transaction, and its object deleted below.
      const { first, copies, gone } = await this.prisma.$transaction((tx) =>
        settleCopiesInTheEvent(tx, {
          eventId,
          uploaderId: callerId,
          photos: verified,
          hashes,
          requestOrder: uniqueIds,
          readyData: (photo) => ({ status: PhotoStatus.READY, sha256: hashes.get(photo.id) ?? null }),
        }),
      );
      // A slot cancelled or swept while its photo was verified is not in the event.
      for (const result of results) {
        if (gone.includes(result.photoId)) result.status = CONFIRM_PHOTO_STATUSES.NOT_FOUND;
      }
      await this.discardCopies(eventId, callerId, verified, copies);
      const unhashed = first.filter((photo) => !hashes.get(photo.id)).length;
      if (unhashed > 0) {
        this.logger.warn(
          { event: "photo.hash_failed", eventId, callerId, unhashed },
          "Confirmed photos could not be hashed; the hash backfill will hash them",
        );
      }
      if (first.length > 0) {
        this.logger.info(
          { event: "photo.uploads_confirmed", eventId, callerId, confirmedCount: first.length },
          "Photo uploads confirmed",
        );
      }
      await this.removeIfRemovedMeanwhile(hashes);
      // Last: it only words the answer, so a failure here leaves no cleanup undone.
      await this.answerCopies(event, callerId, copies, results);
    }

    await this.releaseRejectedSlots(eventId, callerId, missingIds, mismatched);

    return results;
  }

  /**
   * Refuses the whole confirm when any of its photos has the bytes of an
   * intimate or child-safety image the platform removed, with the same 422
   * for both so the answer never says which: those uploads are discarded and
   * their slots released, and nothing else changes. The other photos stay
   * PENDING with their objects, so confirming them again gives their own
   * verdicts, and the discarded ones answer NOT_FOUND (docs/uploads.md).
   */
  private async refuseRemovedImages(
    eventId: string,
    callerId: string,
    verified: Photo[],
    hashes: Map<string, string | null>,
  ): Promise<void> {
    const hashed = [...hashes.values()].filter((hash): hash is string => Boolean(hash));
    const removed = await this.identicalCopiesService.findRemovedImages(hashed);
    const refused = verified.filter((photo) => removed.has(hashes.get(photo.id) ?? ""));
    if (refused.length === 0) return;

    const deletes = await Promise.allSettled(
      refused.map((photo) => deleteObjectWithDerivatives(this.s3Service, photo.s3Key)),
    );
    // An object that could not be deleted keeps its row, which can't become
    // READY: confirm refuses it again, and the sweeper deletes both.
    const releasable = refused.filter((_, index) => deletes[index].status === "fulfilled").map((photo) => photo.id);
    await this.releaseSlots(releasable, {
      event: "photo.upload_refused.removed_image",
      eventId,
      callerId,
      refused: refused.length,
    });
    throw new ApiException("PHOTO_REJECTED_MATCHES_REMOVED_IMAGE");
  }

  /**
   * Checks the hashes again once the photos are READY. A removal that
   * committed between the refusal check and the READY flip looked for copies
   * before these were READY and missed them; this check, made after the
   * flip, then sees its report. So one of the two always catches the photo.
   */
  private async removeIfRemovedMeanwhile(hashes: Map<string, string | null>): Promise<void> {
    const hashed = [...hashes.values()].filter((hash): hash is string => Boolean(hash));
    const removed = await this.identicalCopiesService.findRemovedImages(hashed);
    if (removed.size === 0) return;

    const closed = await this.identicalCopiesService.removeCopies([...new Set(removed.values())]);
    await this.evidenceService.discardImages(closed);
  }

  /**
   * Deletes the objects of second copies of photos the caller already has in
   * the event, with their renditions. Their slots went in the READY
   * transaction, which returned their storage and settled that no confirm can
   * make them READY, so the object goes after the row here, unlike a manual
   * delete. An object that could not be deleted has no row left: it is logged,
   * and the orphan reconciler removes it.
   */
  private async discardCopies(
    eventId: string,
    callerId: string,
    verified: Photo[],
    copies: Map<string, string>,
  ): Promise<void> {
    if (copies.size === 0) return;

    const discarded = verified.filter((photo) => copies.has(photo.id));
    const deletes = await Promise.allSettled(
      discarded.map((photo) => deleteObjectWithDerivatives(this.s3Service, photo.s3Key)),
    );
    let retained = 0;
    deletes.forEach((outcome, index) => {
      if (outcome.status === "fulfilled") return;
      retained += 1;
      this.logger.warn(
        { event: "photo.upload_refused.object_retained", photoId: discarded[index].id, eventId, callerId },
        "Duplicate upload could not be deleted from S3; its slot is released and the orphan reconciler removes it",
      );
    });
    this.logger.info(
      {
        event: "photo.upload_refused.duplicate",
        eventId,
        callerId,
        duplicates: discarded.length,
        released: discarded.length,
        objectsRetained: retained,
        audit: true,
      },
      "Upload slots released",
    );
  }

  /**
   * Answers DUPLICATE for second copies, naming the photo kept only when the
   * caller can open it. One that a report hides from them stays a 404 to its
   * uploader too, so its id is left out, and the answer doesn't say why.
   */
  private async answerCopies(
    event: EventForPhotoVisibility,
    callerId: string,
    copies: Map<string, string>,
    results: ConfirmResult[],
  ): Promise<void> {
    if (copies.size === 0) return;

    const openable = await this.prisma.photo.findMany({
      where: {
        AND: [
          { id: { in: [...new Set(copies.values())] } },
          await this.photoVisibilityService.whereVisibleTo(callerId, event),
        ],
      },
      select: { id: true },
    });
    const openableIds = new Set(openable.map((photo) => photo.id));
    for (const result of results) {
      const existingPhotoId = copies.get(result.photoId);
      if (!existingPhotoId) continue;
      result.status = CONFIRM_PHOTO_STATUSES.DUPLICATE;
      if (openableIds.has(existingPhotoId)) result.existingPhotoId = existingPhotoId;
    }
  }

  /**
   * A MISSING or MISMATCHED verdict is final: the client said the upload was
   * done, and the bytes are absent or not what was declared. Releasing the
   * slot here returns its quota at once instead of after the sweeper's cutoff,
   * and removes a mismatched object rather than leaving it billed under a row
   * that can never become READY. The client mints a fresh slot to retry.
   */
  private async releaseRejectedSlots(
    eventId: string,
    callerId: string,
    missingIds: string[],
    mismatched: Photo[],
  ): Promise<void> {
    if (missingIds.length === 0 && mismatched.length === 0) return;

    // A mismatched object exists in S3: remove it before its row, as a manual
    // delete does, so a failed S3 delete leaves the row for the sweeper to retry.
    // Its derived copies go with it: the image processor renders whatever lands.
    const objectDeletes = await Promise.allSettled(
      mismatched.map((photo) => deleteObjectWithDerivatives(this.s3Service, photo.s3Key)),
    );
    const releasable = [...missingIds];
    objectDeletes.forEach((outcome, index) => {
      const photo = mismatched[index];
      if (outcome.status === "fulfilled") {
        releasable.push(photo.id);
        return;
      }
      this.logger.warn(
        { event: "photo.upload_rejected.object_retained", photoId: photo.id, eventId, callerId },
        "Mismatched upload could not be deleted from S3; its row stays for the sweeper",
      );
    });

    await this.releaseSlots(releasable, {
      event: ALERT_EVENTS.UPLOAD_SLOTS_REJECTED,
      eventId,
      callerId,
      missing: missingIds.length,
      mismatched: mismatched.length,
    });
  }

  async listPhotos(eventId: string, callerId: string, query: ListPhotosQueryDto): Promise<PhotoPage> {
    const event = await this.findEventForCaller(eventId, callerId);

    const ability = await this.abilityFactory.createForCaller(callerId);
    // Listing is reading photos of the event; authorize against a prospective row.
    const prospectivePhoto = subject(PHOTO_SUBJECT, { eventId, event } as unknown as Photo);
    authorize(ability, PHOTO_ACTIONS.READ, prospectivePhoto);

    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    // Decode before querying so a malformed cursor is a 400, not an empty page.
    const afterCursor = keysetAfter(query.cursor);
    // Fetch one extra row to know whether a next page exists. The cursor is
    // the (createdAt, id) keyset the previous page ended at, applied as a
    // WHERE clause: the page stays correct while photos arrive, and also when
    // the photo the cursor points at has since been deleted.
    const photos = await this.prisma.photo.findMany({
      where: {
        AND: [
          this.listPhotosScope(eventId, query),
          accessibleBy(ability, PHOTO_ACTIONS.READ).ofType(PHOTO_SUBJECT) as Prisma.PhotoWhereInput,
          // Reported and blocked photos drop out here (docs/moderation.md).
          await this.photoVisibilityService.whereVisibleTo(callerId, event),
          ...afterCursor,
        ],
      },
      orderBy: KEYSET_ORDER_BY,
      take: limit + 1,
    });

    const page = toKeysetPage(photos, limit);

    const items = await Promise.all(page.items.map((photo) => this.withDownloadUrls(photo)));

    return { items, nextCursor: page.nextCursor };
  }

  /**
   * READY photos in the event, optionally narrowed by uploader and upload-time
   * range. Visibility / CASL still apply on top, so a blocked uploader yields
   * an empty page rather than an error.
   */
  private listPhotosScope(eventId: string, query: ListPhotosQueryDto): Prisma.PhotoWhereInput {
    const addedByIds = query.addedById;
    const createdAt: Prisma.DateTimeFilter | undefined =
      query.createdAfter || query.createdBefore
        ? {
            ...(query.createdAfter ? { gte: new Date(query.createdAfter) } : {}),
            ...(query.createdBefore ? { lte: new Date(query.createdBefore) } : {}),
          }
        : undefined;

    return {
      eventId,
      status: PhotoStatus.READY,
      // One or many uploaders; former members still match by id alone.
      ...(addedByIds?.length === 1
        ? { addedById: addedByIds[0] }
        : addedByIds && addedByIds.length > 1
          ? { addedById: { in: addedByIds } }
          : {}),
      ...(createdAt ? { createdAt } : {}),
    };
  }

  async findOne(photoId: string, callerId: string): Promise<PhotoWithUrl> {
    const photo = await this.prisma.photo.findUnique({
      where: { id: photoId },
      include: { event: { include: eventForPhotoVisibilityInclude(callerId) } },
    });
    // Unverified photos are invisible, same as in the event photo list. The
    // event is read after the photo, and is null when it was deleted in between.
    if (!photo?.event || photo.status !== PhotoStatus.READY) {
      throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Photo", "ID", photoId));
    }

    const ability = await this.abilityFactory.createForCaller(callerId);
    authorize(ability, PHOTO_ACTIONS.READ, subject(PHOTO_SUBJECT, photo));

    // Same filter as the list, so a photo missing there is a 404 here too.
    if (!(await this.photoVisibilityService.isVisibleTo(photoId, callerId, photo.event))) {
      throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Photo", "ID", photoId));
    }

    const { event, ...rest } = photo;
    void event;
    return this.withDownloadUrls(rest);
  }

  /** Local signing only: availability is resolved by the image client, never N S3 HEAD requests. */
  private async withDownloadUrls(photo: Photo): Promise<PhotoWithUrl> {
    const sign = (key: string) =>
      this.s3Service.getPresignedDownloadUrl({ key, expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS });
    const copies = buildPhotoDerivativeS3Keys(photo.s3Key);
    const [url, thumbnailUrl, displayUrl] = await Promise.all([
      sign(photo.s3Key),
      sign(copies.thumb),
      sign(copies.large),
    ]);
    return { ...photo, url, thumbnailUrl, displayUrl };
  }

  async deletePhoto(photoId: string, callerId: string): Promise<void> {
    const photo = await this.prisma.photo.findUnique({
      where: { id: photoId },
      include: { event: { include: eventForPhotoVisibilityInclude(callerId) } },
    });
    // The event is null when it was deleted between the two reads.
    if (!photo?.event) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Photo", "ID", photoId));

    const ability = await this.abilityFactory.createForCaller(callerId);
    const target = subject(PHOTO_SUBJECT, photo);
    const isOwnPhoto = photo.addedById === callerId;
    if (!isOwnPhoto) {
      authorize(ability, PHOTO_ACTIONS.READ, target);
      // Nobody removes someone else's photo while the platform reviews the event
      // or after it suspended it: an unreported photo has no evidence copy, so it
      // would be gone before anyone looked. The uploader can still take back
      // their own (docs/moderation.md §7, §8).
      if (ability.can(PHOTO_ACTIONS.DELETE, target)) assertNotHeldByPlatform(photo.event);
      // A photo GET /photos/:photoId answers 404 for is a 404 here too: no
      // refusal says it exists, and nobody deletes what they can't look at.
      if (
        photo.status !== PhotoStatus.READY ||
        !(await this.photoVisibilityService.isVisibleTo(photoId, callerId, photo.event))
      ) {
        throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Photo", "ID", photoId));
      }
    }
    // Uploaders may delete their own photos; any other member needs to be an organizer.
    authorize(ability, PHOTO_ACTIONS.DELETE, target, {
      isMember: photo.event.eventAccesses.length > 0,
      refusal: "ORGANIZER_ONLY",
    });

    let reports: DeletedTargetReports | null = null;
    while (!reports) reports = await this.deleteWithObject(photo, callerId);
    logEscalations(this.logger, reports.escalated, ReportEscalation.TARGET_DELETED, { callerId });

    // closedReports > 0 with the uploader as caller is someone removing a
    // photo reported against them; the audit log keeps that visible.
    this.logger.info(
      {
        event: "photo.deleted",
        photoId,
        eventId: photo.eventId,
        callerId,
        uploaderId: photo.addedById,
        closedReports: reports.closed,
        escalatedReports: reports.escalated.length,
        audit: true,
      },
      "Photo deleted",
    );
  }

  /**
   * Deletes the photo's object, then its row, and settles its OPEN reports:
   * closed, or moved to the platform when this delete isn't a verdict on them
   * (closeReportsOnDeletedPhotos). S3 first: if it fails the row survives and
   * the delete can be retried. A reported photo is copied to evidence before it
   * goes; if that copy fails the original stays for the evidence job, with its
   * derived copies, and the row goes all the same.
   *
   * All of it with the photo locked. A report that comes meanwhile waits and
   * finds no photo; one saved since the copies were made has none yet, so this
   * deletes nothing and answers null, to be called again. The copies are made
   * before the lock, as they need a connection of their own.
   */
  private async deleteWithObject(photo: Photo, callerId: string): Promise<DeletedTargetReports | null> {
    const { id: photoId, eventId, s3Key } = photo;
    const isOwnPhoto = photo.addedById === callerId;
    const notFound = () => new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Photo", "ID", photoId));
    const reported = { where: { objectS3Key: s3Key } };

    const copied = await this.prisma.reportEvidence.count(reported);
    const { deletable } = await this.evidenceService.preserveBeforeDelete([s3Key]);
    return this.prisma.$transaction(
      async (tx) => {
        await lockEventReports(tx, eventId);
        // Checked again with the event locked until the object is gone: once a
        // suspension or a review has been answered, or the gallery has closed, no
        // photo of someone else's disappears any more. In a closed gallery it is a 404.
        const event = isOwnPhoto ? null : await lockEventState(tx, eventId);
        if (event) {
          assertNotHeldByPlatform(event);
          if (galleryStateOf(event) === GALLERY_STATES.CLOSED) throw notFound();
        }
        // None left after a concurrent delete (a double tap, a retry after a timeout).
        const [locked] = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "Photo" WHERE "id" = ${photoId}::uuid FOR UPDATE`;
        if (!locked) throw notFound();
        if ((await tx.reportEvidence.count(reported)) > copied) return null;

        if (deletable.length > 0) await deleteObjectWithDerivatives(this.s3Service, s3Key);
        const settled = await closeReportsOnDeletedPhotos(tx, [photoId], {
          id: callerId,
          role: isOwnPhoto ? ReportActorRole.SUBJECT : ReportActorRole.ORGANIZER,
        });
        await tx.photo.delete({ where: { id: photoId } });
        return settled;
      },
      { timeout: PHOTO_DELETE_LOCK_TIMEOUT_MS },
    );
  }
}
