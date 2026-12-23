import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Event, Prisma, ReportEscalation, ReportQueue, ReportStatus } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { lockEventState, NOT_HELD_BY_PLATFORM } from "src/moderation/pending-moderation";
import { lockEventReports } from "src/moderation/report-closure";
import { escalateToPlatform, logEscalations } from "src/moderation/report-escalation";
import { EventPlanService } from "src/plans/event-plan.service";
import { PrismaService } from "src/prisma/prisma.service";
import { saveGallerySummary } from "./gallery-summary";
import { PhotoPurgeService } from "./photo-purge.service";
import { GALLERY_CLOSE_PHOTO_CHUNK_SIZE, GALLERY_EMPTIED_AFTER_MS } from "./photos.constants";

/** What one run did. Bytes are a decimal string so the heartbeat stays JSON. */
export interface GalleryCloseResult {
  /** Galleries whose window had ended and that this run closed. */
  closed: number;
  /** Galleries closed earlier that still held photos nothing holds, emptied this run. */
  swept: number;
  photosRemoved: number;
  bytesRemoved: string;
  /** Photos left in the galleries closed this run: an OPEN report, a review or a suspension holds them. */
  photosKept: number;
  /** Galleries whose close or sweep threw; the next run retries each one. */
  failed: number;
}

interface RunTotals extends Omit<GalleryCloseResult, "bytesRemoved"> {
  bytesRemoved: bigint;
}

interface RemovedPhotos {
  photos: number;
  bytes: bigint;
}

type DueGallery = Pick<Event, "id" | "planId" | "galleryClosesAt">;

/**
 * The photos a closed gallery no longer holds: every one without an OPEN
 * report, in an event that is neither under review nor suspended. A reported
 * photo stays as evidence until its reports are closed, and every photo of an
 * event the platform holds stays until it lets go: a suspension can turn out to
 * be wrong (docs/moderation.md §7). The sweep removes them after that.
 */
const REMOVABLE_PHOTOS: Prisma.PhotoWhereInput = {
  reports: { none: { status: ReportStatus.OPEN } },
  event: NOT_HELD_BY_PLATFORM,
};

/**
 * Closes galleries whose window has ended (docs/event-quotas.md): marks the
 * event closed and removes its photos. The event, its members and its cover
 * stay. Rows go first and objects after, as an event delete does; an object
 * that cannot be deleted is an orphan for the daily reconciler.
 *
 * Each run makes two passes, each over at most `photos.galleryCloseBatchSize`
 * galleries:
 *
 * 1. Close: claim each due gallery by setting `galleryClosedAt`, save what it
 *    held (docs/usage-numbers.md) and move its open organizer reports to the
 *    platform in one transaction, then remove its photos.
 * 2. Sweep: empty galleries closed earlier that still hold photos nothing
 *    holds any more: their reports were resolved since, the event's review was
 *    lifted or it was restored, an upload landed late, or a run stopped half
 *    way. One that holds no photo at all any more is marked `galleryEmptiedAt`,
 *    and later runs skip it, so a run costs what is left to do and not how many
 *    galleries ever closed.
 *
 * Nothing is visible in the meantime: from the close time on, reads show a
 * closed gallery's photos to nobody (PhotoVisibilityService).
 */
@Injectable()
export class GalleryCloseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly photoPurgeService: PhotoPurgeService,
    private readonly eventPlanService: EventPlanService,
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async closeDueGalleries(now: Date = new Date()): Promise<GalleryCloseResult> {
    const batchSize = this.configService.getOrThrow<number>("photos.galleryCloseBatchSize");
    const run: RunTotals = { closed: 0, swept: 0, photosRemoved: 0, bytesRemoved: 0n, photosKept: 0, failed: 0 };

    const due = await this.prisma.event.findMany({
      where: { galleryClosedAt: null, galleryClosesAt: { lte: now } },
      orderBy: { galleryClosesAt: "asc" },
      take: batchSize,
      select: { id: true, planId: true, galleryClosesAt: true },
    });
    for (const gallery of due) {
      await this.isolate(gallery.id, run, async () => {
        const closed = await this.closeGallery(gallery, now);
        if (!closed) return;
        run.closed += 1;
        run.photosRemoved += closed.removed.photos;
        run.bytesRemoved += closed.removed.bytes;
        run.photosKept += closed.kept;
      });
    }

    const leftovers = await this.prisma.event.findMany({
      where: {
        galleryEmptiedAt: null,
        galleryClosedAt: { not: null },
        ...NOT_HELD_BY_PLATFORM,
        photos: { some: REMOVABLE_PHOTOS },
      },
      take: batchSize,
      select: { id: true },
    });
    for (const { id } of leftovers) {
      await this.isolate(id, run, async () => {
        const removed = await this.removePhotos(id);
        this.logger.info(
          {
            event: "event.gallery.swept",
            eventId: id,
            photosRemoved: removed.photos,
            bytesRemoved: removed.bytes.toString(),
            audit: true,
          },
          "Removed photos a closed gallery no longer keeps",
        );
        run.swept += 1;
        run.photosRemoved += removed.photos;
        run.bytesRemoved += removed.bytes;
      });
    }

    await this.markEmptied(now);

    return { ...run, bytesRemoved: run.bytesRemoved.toString() };
  }

  /**
   * Marks the closed galleries without a photo, kept ones included: those an
   * OPEN report, a review or a suspension still holds come back next run. Also marks the
   * galleries that closed before the column existed, on the first run.
   */
  private async markEmptied(now: Date): Promise<void> {
    await this.prisma.event.updateMany({
      where: {
        galleryEmptiedAt: null,
        galleryClosedAt: { lte: new Date(now.getTime() - GALLERY_EMPTIED_AFTER_MS) },
        photos: { none: {} },
      },
      data: { galleryEmptiedAt: now },
    });
  }

  /**
   * Claims a due gallery and empties it. The claim is conditional, so a close
   * time moved later since the gallery was picked, or another instance closing
   * it first, leaves it alone (null).
   *
   * The claim, the summary and the escalation commit together: one that fails
   * undoes the claim, so the gallery is due again and the next run retries it.
   * Photos only go after that, so none goes without the summary.
   */
  private async closeGallery(gallery: DueGallery, now: Date): Promise<{ removed: RemovedPhotos; kept: number } | null> {
    const claimed = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await lockEventReports(tx, gallery.id);
      const claim = await tx.event.updateMany({
        where: { id: gallery.id, galleryClosedAt: null, galleryClosesAt: { lte: now } },
        data: { galleryClosedAt: now },
      });
      if (claim.count === 0) return null;

      await saveGallerySummary(tx, gallery.id, now);
      const summary = await tx.gallerySummary.findUniqueOrThrow({ where: { eventId: gallery.id } });

      // Organizers can't see a closed gallery's photos, so they can't judge its
      // reports any more: the open ones go to the platform (docs/moderation.md §3).
      const open = await tx.report.findMany({
        where: { eventId: gallery.id, status: ReportStatus.OPEN, queue: ReportQueue.ORGANIZERS },
        select: { id: true },
      });
      const escalated = await escalateToPlatform(
        tx,
        open.map((report) => report.id),
        ReportEscalation.GALLERY_CLOSED,
      );
      return { summary, escalated };
    });
    if (claimed === null) return null;
    const { summary, escalated } = claimed;
    logEscalations(this.logger, escalated, ReportEscalation.GALLERY_CLOSED);

    const plan = await this.eventPlanService.planFor(gallery.planId);
    const removed = await this.removePhotos(gallery.id);
    const kept = await this.prisma.photo.count({ where: { eventId: gallery.id } });

    this.logger.info(
      {
        event: "event.gallery.closed",
        eventId: gallery.id,
        plan: plan.code,
        planVersion: plan.version,
        galleryClosesAt: gallery.galleryClosesAt,
        members: summary.members,
        photos: summary.photos,
        bytes: summary.bytes.toString(),
        photosRemoved: removed.photos,
        photosKept: kept,
        audit: true,
      },
      "Gallery closed",
    );
    return { removed, kept };
  }

  /**
   * Removes the gallery's photos that nothing holds, a chunk at a time:
   * the rows, then their objects. Small chunks keep every statement short, and
   * a run that stops half way leaves the rest to the next sweep.
   *
   * Each chunk is looked at again with its rows locked: a photo reported, or an
   * event suspended or put under review, since the chunk was picked keeps its photos.
   */
  private async removePhotos(eventId: string): Promise<RemovedPhotos> {
    const removed: RemovedPhotos = { photos: 0, bytes: 0n };
    for (;;) {
      const picked = await this.prisma.photo.findMany({
        where: { eventId, ...REMOVABLE_PHOTOS },
        take: GALLERY_CLOSE_PHOTO_CHUNK_SIZE,
        select: { id: true },
      });
      if (picked.length === 0) return removed;

      const ids = picked.map((photo) => photo.id);
      const chunk = await this.prisma.$transaction(async (tx) => {
        await lockEventReports(tx, eventId);
        await lockEventState(tx, eventId);
        // A report being filed on one of them holds its row until it is saved.
        await tx.$queryRaw`SELECT 1 FROM "Photo" WHERE "id" = ANY(${ids}::uuid[]) ORDER BY "id" FOR UPDATE`;
        const removable = await tx.photo.findMany({
          where: { id: { in: ids }, ...REMOVABLE_PHOTOS },
          select: { id: true, s3Key: true, sizeBytes: true },
        });
        await tx.photo.deleteMany({ where: { id: { in: removable.map((photo) => photo.id) } } });
        return removable;
      });
      await this.photoPurgeService.purgeObjects(
        chunk.map((photo) => photo.s3Key),
        { event: ALERT_EVENTS.GALLERY_PHOTOS_PURGED, eventId },
      );
      removed.photos += chunk.length;
      removed.bytes += chunk.reduce((sum, photo) => sum + BigInt(photo.sizeBytes), 0n);

      if (picked.length < GALLERY_CLOSE_PHOTO_CHUNK_SIZE) return removed;
    }
  }

  /** Runs one gallery's work. A failure is logged and counted, and the run moves on. */
  private async isolate(eventId: string, run: RunTotals, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      run.failed += 1;
      this.logger.error(
        { err: error as Error, event: ALERT_EVENTS.GALLERY_CLOSE_FAILED, eventId },
        "Gallery close failed; the next run retries it",
      );
    }
  }
}
