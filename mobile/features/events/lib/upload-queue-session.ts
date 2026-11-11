import type { UploadQueue, UploadItem } from "./upload-queue";

/**
 * On the roll, as a new frame or as the frame that already had these bytes:
 * nothing more to do, so it leaves the queue once the roll refreshes.
 */
export const isFinished = (item: UploadItem): boolean =>
  item.status.kind === "uploaded" || item.status.kind === "inEvent";

/** Completed rows are presentation history for one visit, never durable jobs. */
export const retainCompletedQueueRows = (previous: UploadQueue, current: UploadQueue): UploadQueue => {
  const live = new Map(current.items.map((item) => [item.key, item]));
  const seen = new Set(previous.items.map((item) => item.key));
  const existing = previous.items
    .map((item) => live.get(item.key) ?? (isFinished(item) ? item : null))
    .filter((item): item is UploadItem => item !== null);
  return { ...current, items: [...current.items.filter((item) => !seen.has(item.key)), ...existing] };
};
