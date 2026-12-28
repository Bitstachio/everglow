import { useState } from "react";
import { originalCacheKey } from "../../lib/photo-preview";
import type { PhotoResponseDto } from "../../types";
import type { RenewPhoto } from "./use-viewer-photo";

/**
 * The original of a photo someone zoomed in on, to lay over the picture that
 * is already there. That one stays until the original has loaded, and for good
 * if it can't be had, so nothing here shows loading or failure. An expired
 * link is renewed once.
 *
 * It waits for the zoom, on Wi-Fi too: an original is several megabytes, and
 * the copy is sharp until then.
 */
export const useZoomedOriginal = ({
  photo,
  wanted,
  onRetry,
}: {
  photo: PhotoResponseDto;
  wanted: boolean;
  onRetry: RenewPhoto;
}) => {
  // The link it starts with: the roll signs new ones on every refetch, and
  // taking those over would load the original again under someone's fingers.
  const [link, setLink] = useState<{ uri: string; renewed: boolean } | null>(null);
  if (wanted && !link) setLink({ uri: photo.url, renewed: false });
  if (!wanted && link) setLink(null);

  const onError = () => {
    if (!link || link.renewed) return;
    void onRetry().then(
      (links) => {
        if (links) setLink((current) => current && { uri: links.url, renewed: true });
      },
      () => {},
    );
  };

  return { source: link && { uri: link.uri, cacheKey: originalCacheKey(photo.id) }, onError };
};
