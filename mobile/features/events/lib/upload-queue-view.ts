import type { PhotoResponseDto } from "../types";
import type { UploadQueue, UploadItem } from "./upload-queue";

/** What the queue adds up to, for the line over the shutter and the queue's title. */
export type UploadSummary = {
  /** Files that can go: everything but the rejected. */
  sendable: number;
  uploaded: number;
  /** Already on the roll from this person: done, but not a new frame. */
  inEvent: number;
  /** Waiting or sending. */
  inFlight: number;
  /** Failed for a reason retrying can fix. */
  retryable: number;
  /** Of those, failed without an answer: no network, or Everglow or the login out of reach. */
  lostConnection: number;
  noRoom: number;
  closed: number;
  rejected: number;
};

/** Photos that didn't go and won't on their own. */
export const uploadsNeedAttention = (queue: UploadSummary) =>
  queue.retryable + queue.noRoom + queue.closed + queue.rejected > 0;

/** Photos not in the event that nothing is sending: they didn't take, or wait for a connection. */
export const notUploadedCount = (queue: UploadQueue, online: boolean) => {
  const { inFlight, retryable, noRoom, closed, rejected } = summarizeQueue(queue);
  return retryable + noRoom + closed + rejected + (online ? 0 : inFlight);
};

export const summarizeQueue = (queue: UploadQueue): UploadSummary => {
  const summary: UploadSummary = {
    sendable: 0,
    uploaded: 0,
    inEvent: 0,
    inFlight: 0,
    retryable: 0,
    lostConnection: 0,
    noRoom: 0,
    closed: 0,
    rejected: 0,
  };
  for (const { status } of queue.items) {
    if (status.kind === "rejected") {
      summary.rejected += 1;
      continue;
    }
    // Neither can go again: the file is gone, or the API refused its bytes for good.
    if (status.kind === "failed" && (status.reason === "missing" || status.reason === "cantAdd")) {
      summary.rejected += 1;
      continue;
    }
    summary.sendable += 1;
    if (status.kind === "uploaded") summary.uploaded += 1;
    else if (status.kind === "inEvent") summary.inEvent += 1;
    else if (status.kind === "waiting" || status.kind === "sending") summary.inFlight += 1;
    else if (status.reason === "noRoom") summary.noRoom += 1;
    else if (status.reason === "closed") summary.closed += 1;
    else {
      summary.retryable += 1;
      if (status.reason === "connection") summary.lostConnection += 1;
    }
  }
  return summary;
};

/** How far a file has uploaded, from 0 (just picked) to 1 (on the roll). */
export const uploadedAmount = (item: UploadItem): number => {
  const { status } = item;
  if (status.kind === "uploaded") return 1;
  if (status.kind === "sending") return item.sizeBytes > 0 ? Math.min(0.9, status.bytesSent / item.sizeBytes) : 0;
  return 0;
};

/** A picked photo in the gallery while it uploads. */
export type UploadingPhoto = {
  item: UploadItem;
  /** The number it takes in the event, after the photos already there. */
  number: number;
  /** 0 (just picked) to 1 (uploaded). */
  uploadProgress: number;
  /** It didn't make it: crossed out where it was. */
  crossed: boolean;
};

/**
 * The roll lists photos newest first: a later mint first, and within one mint
 * (one timestamp) by id, descending. Files not minted yet will be newer still.
 */
const sheetOrder = (a: UploadItem, b: UploadItem): number => {
  if (!a.minted || !b.minted) return (a.minted ? 1 : 0) - (b.minted ? 1 : 0);
  if (a.minted.seq !== b.minted.seq) return b.minted.seq - a.minted.seq;
  return a.minted.photoId < b.minted.photoId ? 1 : a.minted.photoId > b.minted.photoId ? -1 : 0;
};

/**
 * The queue's photos at the top of the sheet, in the order the roll will list
 * them once they land, until the roll's own photos include them. Rejected
 * files never reach the sheet, and neither does a copy of a frame the roll
 * already has: that frame stays where it is.
 */
export const uploadingPhotos = (
  items: UploadItem[],
  photos: Pick<PhotoResponseDto, "id">[],
  frameCount: number,
): UploadingPhoto[] => {
  const onRoll = new Set(photos.map((photo) => photo.id));
  const pending = items
    .filter(
      ({ status }) =>
        status.kind !== "rejected" &&
        status.kind !== "inEvent" &&
        !(status.kind === "uploaded" && (status.listed || onRoll.has(status.photoId))),
    )
    .sort(sheetOrder);
  return pending.map((item, index) => ({
    item,
    number: frameCount + pending.length - index,
    uploadProgress: uploadedAmount(item),
    crossed: item.status.kind === "failed",
  }));
};
