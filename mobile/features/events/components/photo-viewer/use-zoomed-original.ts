import NetInfo from "@react-native-community/netinfo";
import { useEffect, useState } from "react";
import { originalCacheKey } from "../../lib/photo-preview";
import type { PhotoResponseDto } from "../../types";
import type { RenewPhoto } from "./use-viewer-photo";

/** How long someone stays on a photo before its original is fetched, so swiping past fetches none. */
export const STAY_MS = 1000;

/** Whether someone has stayed on a photo while on Wi-Fi that isn't metered, such as another phone's hotspot. */
const useStayedOnWifi = (showing: boolean) => {
  const [stayed, setStayed] = useState(false);
  useEffect(() => {
    if (!showing) return;
    let current = true;
    const timer = setTimeout(() => {
      void NetInfo.fetch().then(
        ({ type, details }) => {
          if (current && type === "wifi" && !details.isConnectionExpensive) setStayed(true);
        },
        () => {},
      );
    }, STAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
      setStayed(false);
    };
  }, [showing]);
  return stayed;
};

/**
 * The original of a photo someone zoomed in on, to lay over the picture that
 * is already there. That one stays until the original has loaded, and for good
 * if it can't be had, so nothing here shows loading or failure. An expired
 * link is renewed once.
 *
 * On Wi-Fi it is fetched before anyone zooms (`ahead`), so the zoom is sharp
 * from the start. On mobile data it waits for the zoom: an original is several
 * megabytes.
 */
export const useZoomedOriginal = ({
  photo,
  showingCopy,
  wanted,
  onRetry,
}: {
  photo: PhotoResponseDto;
  /** The photo is on screen, as its copy. */
  showingCopy: boolean;
  wanted: boolean;
  onRetry: RenewPhoto;
}) => {
  const ahead = useStayedOnWifi(showingCopy);
  const needed = wanted || ahead;
  // The link it starts with: the roll signs new ones on every refetch, and
  // taking those over would load the original again under someone's fingers.
  const [link, setLink] = useState<{ uri: string; renewed: boolean } | null>(null);
  if (needed && !link) setLink({ uri: photo.url, renewed: false });
  if (!needed && link) setLink(null);

  const onError = () => {
    if (!link || link.renewed) return;
    void onRetry().then(
      (links) => {
        if (links) setLink((current) => current && { uri: links.url, renewed: true });
      },
      () => {},
    );
  };

  return { source: link && { uri: link.uri, cacheKey: originalCacheKey(photo.id) }, ahead, onError };
};
