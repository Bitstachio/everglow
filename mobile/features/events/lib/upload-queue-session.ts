import type { UploadQueue, UploadItem } from "./upload-queue";

/** Completed rows are presentation history for one visit, never durable jobs. */
export const retainCompletedQueueRows = (previous: UploadQueue, current: UploadQueue): UploadQueue => {
  const live = new Map(current.items.map((item) => [item.key, item]));
  const seen = new Set(previous.items.map((item) => item.key));
  const existing = previous.items
    .map((item) => live.get(item.key) ?? (item.status.kind === "uploaded" ? item : null))
    .filter((item): item is UploadItem => item !== null);
  return { ...current, items: [...current.items.filter((item) => !seen.has(item.key)), ...existing] };
};
