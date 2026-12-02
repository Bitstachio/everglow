import { useRollPreviewQuery } from "../api/queries";
import { PREVIEW_PHOTOS, toEventPhotos, type EventPhoto } from "../lib/events";
import type { Event } from "../types";

/** An open roll's latest photos, for its strip on Home. Other rolls have none to show. */
export const useRollPreview = (event: Event): EventPhoto[] => {
  const enabled = event.galleryState === "OPEN" && event.status !== "SUSPENDED";
  const { data: photos = [] } = useRollPreviewQuery(event.id, PREVIEW_PHOTOS, enabled);
  // Disabled queries retain cached data; hidden rolls must not render that old data.
  return enabled ? toEventPhotos(photos) : [];
};
