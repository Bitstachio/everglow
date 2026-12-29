import type { PhotoPreview } from "@/components/ui/retrying-photo";
import type { PhotoResponseDto } from "../types";

/**
 * How long after a photo is added its thumbnail may still be on its way. The
 * image processor writes it within seconds of the upload; a redelivered job
 * comes back after six minutes. Past this, a thumbnail that fails to load was
 * never written (an older upload, or processing failed).
 */
export const THUMBNAIL_LATE_MS = 10 * 60_000;

/** Cache identity of a photo's thumbnail, independent of its URL signature. */
export const thumbnailCacheKey = (photoId: string) => `photo:${photoId}:thumbnail`;

/** Cache identity of the screen-sized copy the viewer opens. */
export const displayCacheKey = (photoId: string) => `photo:${photoId}:display`;

/** Cache identity of a photo's original. The viewer loads it under the same key, so one download serves both. */
export const originalCacheKey = (photoId: string) => `photo:${photoId}:original`;

/** How much the reports screens blur a photo nobody has chosen to look at: in the list, and on its own page. */
export const REPORT_BLUR = { row: 24, page: 40 } as const;

/**
 * Where an iPhone keeps the blurred copy of a picture. `expo-image` halves the
 * radius (`ImageModule.swift`), and SDWebImage adds its blur to the key.
 */
export const blurredCacheKey = (cacheKey: string, blurRadius: number) =>
  `${cacheKey}-SDImageBlurTransformer(${(blurRadius / 2).toFixed(6)})`;

/**
 * A photo's thumbnail link, when it has a thumbnail to ask for. The API sends
 * a null display link for a photo that never gets copies (the image worker
 * can't read HEIC). One job writes both, so its thumbnail isn't there either.
 */
export const thumbnailUri = (photo: Pick<PhotoResponseDto, "thumbnailUrl" | "displayUrl">): string | undefined =>
  photo.displayUrl === null ? undefined : photo.thumbnailUrl || undefined;

/**
 * Whether a photo is new enough that its thumbnail and screen-sized copy may
 * not be written yet. An unreadable date counts as new: retrying costs less
 * than an original.
 */
export const copiesMayBeLate = (photo: Pick<PhotoResponseDto, "createdAt">, now: number = Date.now()) =>
  !(now - new Date(photo.createdAt).getTime() >= THUMBNAIL_LATE_MS);

/**
 * How every small preview of a photo loads: its thumbnail, and the original
 * when the thumbnail is missing. A new photo's thumbnail is retried a few
 * times first, since it may not be written yet, and then asked for now and
 * then over two minutes while its original shows; an older one goes to the
 * original after one retry. The original is full size, so this only
 * happens for photos that have no thumbnail.
 */
export const photoPreview = (
  photo: Pick<PhotoResponseDto, "id" | "url" | "thumbnailUrl" | "displayUrl" | "createdAt">,
  now: number = Date.now(),
): PhotoPreview & { cacheKey: string } => ({
  // Without one, the preview goes straight to the original.
  uri: thumbnailUri(photo),
  cacheKey: thumbnailCacheKey(photo.id),
  fallback: { uri: photo.url, cacheKey: originalCacheKey(photo.id) },
  mayBeLate: copiesMayBeLate(photo, now),
});
