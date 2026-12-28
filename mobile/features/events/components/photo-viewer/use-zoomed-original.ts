import { useState } from "react";
import { originalCacheKey } from "../../lib/photo-preview";
import type { PhotoResponseDto } from "../../types";
import type { RenewPhoto } from "./use-viewer-photo";

/** A download of the original: the zoom-in it is for, and whether its link was renewed or it has failed. */
type Attempt = { zoomIn: number; uri: string; renewed: boolean; failed: boolean };

/**
 * The original of a photo someone zoomed in on, to lay over the picture that
 * is already there. That one stays until the original has loaded, or for as
 * long as it can't be had, so nothing here shows loading or failure. An
 * expired link is renewed once. After that it is tried again only when
 * someone zooms out and in again, once for each time.
 *
 * It waits for the zoom, on Wi-Fi too: an original is several megabytes, and
 * the copy is sharp until then.
 */
export const useZoomedOriginal = ({
  photo,
  zoomIn,
  onRetry,
}: {
  photo: PhotoResponseDto;
  /** The latest zoom-in, a number that goes up with each one; 0 while the original isn't wanted. */
  zoomIn: number;
  onRetry: RenewPhoto;
}) => {
  // The link it starts with: the roll signs new ones on every refetch, and
  // taking those over would load the original again under someone's fingers.
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  if (!zoomIn && attempt) setAttempt(null);
  if (zoomIn && (!attempt || (attempt.failed && attempt.zoomIn !== zoomIn))) {
    setAttempt({ zoomIn, uri: photo.url, renewed: false, failed: false });
  }

  const onError = () => {
    if (!attempt) return;
    // Only this attempt: another one may have started while the link was renewed.
    const change = (to: Partial<Attempt>) => setAttempt((now) => (now === attempt ? { ...attempt, ...to } : now));
    if (attempt.renewed) return change({ failed: true });
    void onRetry().then(
      (links) => change(links ? { uri: links.url, renewed: true } : { failed: true }),
      () => change({ failed: true }),
    );
  };

  return {
    source: attempt && { uri: attempt.uri, cacheKey: originalCacheKey(photo.id) },
    // The same link again is a new download.
    key: attempt && `${attempt.zoomIn}:${attempt.uri}`,
    onError,
  };
};
