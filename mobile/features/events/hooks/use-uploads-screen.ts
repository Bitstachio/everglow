import { hasEnded } from "../lib/invite-status";
import { photoPreview } from "../lib/photo-preview";
import { summarizeQueue } from "../lib/upload-queue-view";
import { useCallback, useEffect } from "react";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useEventPhotosQuery, useEventQuery } from "../api/queries";
import { useMayShowPhotos } from "../api/refusals";
import {
  cancelQueue,
  localFileFor,
  openQueueSession,
  reconcileQueuePhotos,
  removeFromQueue,
  retryQueue,
  useQueueOnline,
  useUploadQueueSession,
} from "../lib/upload-queue";

/** 08.3 / 08.5: every file in the queue and how it's doing. Leaving doesn't stop it. */
export const useUploadsScreen = () => {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;

  const eventQuery = useEventQuery(eventId);
  const event = eventQuery.data ?? null;
  const mayShowPhotos = useMayShowPhotos(eventId, event);
  const visible = mayShowPhotos && event?.galleryState === "OPEN";
  const photosQuery = useEventPhotosQuery(eventId, visible);
  const photos = visible ? (photosQuery.data ?? []) : [];
  const uploaded = new Map(photos.map((photo) => [photo.id, photo]));
  useFocusEffect(useCallback(() => (eventId ? openQueueSession(eventId) : undefined), [eventId]));
  const queue = useUploadQueueSession(eventId);
  const online = useQueueOnline();
  useEffect(() => {
    if (eventId && visible && photosQuery.data) reconcileQueuePhotos(eventId, photosQuery.data);
  }, [eventId, visible, photosQuery.data]);

  return {
    eventId,
    title: event?.title ?? "",
    entries: queue.items.map((item) => {
      const status = item.status;
      // A copy of a frame already on the roll shows that frame.
      const photoId = status.kind === "uploaded" || status.kind === "inEvent" ? status.photoId : undefined;
      const photo = photoId ? uploaded.get(photoId) : undefined;
      // The roll can release a completed local file once its thumbnail loads.
      const previewable = visible && !(status.kind === "rejected" && status.reason === "video");
      // The event's preview under the same stable keys the photo grid caches it by;
      // otherwise the local file, which the row decodes at its own small size.
      const preview = previewable && photo ? photoPreview(photo) : undefined;
      // A copy's local file is released as soon as the roll says it has it.
      // Until the list has the kept frame (picked twice in one go), its own local file stands in.
      const local = status.kind === "inEvent" ? ((photoId && localFileFor(photoId)) ?? "") : item.uri;
      return {
        ...item,
        uri: previewable ? (preview ? (preview.uri ?? "") : local) : "",
        cacheKey: preview?.cacheKey,
        fallback: preview?.fallback,
        mayBeLate: preview?.mayBeLate,
      };
    }),
    summary: summarizeQueue(queue),
    /** An organizer ended it, and its photos are still there: what was too late says so. */
    ended: event !== null && hasEnded(event),
    /** Waiting files wait for the connection, and say so. */
    offline: !online,
    onBack: () => (router.canGoBack() ? router.back() : eventId && router.replace(`/events/${eventId}`)),
    onCancelRest: () => {
      if (eventId) cancelQueue(eventId);
    },
    onRetry: () => {
      if (eventId) retryQueue(eventId);
    },
    onRetryOne: (key: string) => {
      if (eventId) retryQueue(eventId, undefined, false, key);
    },
    onRemove: (key: string) => {
      if (eventId) removeFromQueue(eventId, key);
    },
  };
};
