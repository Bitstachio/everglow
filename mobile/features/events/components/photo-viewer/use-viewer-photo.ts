import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { gaveUpOnImage, giveUpOnImage } from "@/components/ui/retrying-photo";
import { useIsOnline } from "@/hooks/use-is-online";
import { isMissingPicture } from "@/lib/missing-picture";
import { copiesMayBeLate, displayCacheKey, originalCacheKey, thumbnailUri } from "../../lib/photo-preview";
import type { PhotoResponseDto } from "../../types";

/** How long a photo may go without a byte arriving before the viewer offers Try again. */
export const STALL_MS = 30_000;

type ViewerPhotoStatus = "loading" | "loaded" | "failed";

type FailReason = "image_error" | "timeout" | "refresh_error";

type Links = Pick<PhotoResponseDto, "url" | "thumbnailUrl" | "displayUrl">;

/** Renews the current frame's links; resolves with them when it can. */
export type RenewPhoto = () => Promise<Links | void>;

type Sources = {
  photoId: string;
  attempt: number;
  original: string;
  thumbnail?: string;
  /** The screen-sized copy; without one, the original is shown. */
  copy?: string;
};

/** The links an attempt starts with. A copy found missing isn't asked for again this session. */
const sourcesFor = (photoId: string, attempt: number, links: Links): Sources => ({
  photoId,
  attempt,
  original: links.url,
  thumbnail: thumbnailUri(links),
  copy: gaveUpOnImage(displayCacheKey(photoId)) ? undefined : links.displayUrl || undefined,
});

/**
 * Loads one frame's photo and keeps it recoverable: its screen-sized copy, or
 * the original when there is no copy. Every page the pager mounts tracks
 * whether its photo has displayed, so a preloaded neighbour is already sharp
 * when it becomes current. Only the current frame shows loading, stalls,
 * renews its link or offers Try again.
 *
 * A slow download carries on as long as bytes keep arriving; only one that
 * stalls for `STALL_MS` gives up, since giving up unmounts the image and
 * cancels what has arrived so far.
 *
 * Only a copy that isn't there gives way to the original, and only in the
 * current frame. A copy that failed because of the network is asked for again:
 * the original is several times its size, so it would do worse. A photo that
 * turns out to have no copy isn't asked for it again this session, unless it is
 * new enough that its copy may still be on its way.
 *
 * A cached contact sheet can outlive its signed links, so the current frame's
 * first failure on each visit renews the links once by itself, with
 * the spinner still up, and starts over from the copy. A second error, a
 * failed renewal or a stall offers Try again. A neighbour that fails waits
 * until it is current, then does the same.
 *
 * A photo that offers Try again also tries once by itself each time the phone
 * gets its network back.
 */
export const useViewerPhoto = ({
  photo,
  active,
  onRetry,
}: {
  photo: PhotoResponseDto;
  /** The frame on screen, rather than a neighbour kept ready. */
  active: boolean;
  onRetry: RenewPhoto;
}) => {
  const photoId = photo.id;
  const [status, setStatus] = useState<ViewerPhotoStatus>("loading");
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  // Gallery refetches re-sign every URL, including when the app returns from
  // the Photos permission prompt during a save. The image behind a cache key
  // does not change, so keep the URL this attempt started with; only a new
  // attempt picks up a new one. Re-signing used to reload the open original
  // in place while it reported "loaded". A renewal hands over its links
  // directly: the contact sheet it also updates may reach this page a render
  // later.
  const [renewedLinks, setRenewedLinks] = useState<Links | null>(null);
  const [sources, setSources] = useState(() => sourcesFor(photoId, attempt, photo));
  if (sources.photoId !== photoId || sources.attempt !== attempt) {
    setSources(sourcesFor(photoId, attempt, renewedLinks ?? photo));
  }
  const copyMissing = useRef(false);
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const renewed = useRef(false);
  const pending = useRef(false);
  const mounted = useRef(true);
  // A neighbour's failure waits until it is current, then is handled like any
  // other: renewal always targets the open frame, and so does an original.
  const failedWhileInactive = useRef<{ missing: boolean } | null>(null);
  const handleFailureLatest = useRef<(missing: boolean) => void>(() => {});
  const isOnline = useIsOnline();
  const wasOffline = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Each visit to a frame gets one automatic renewal.
  useEffect(() => {
    if (!active) return;
    renewed.current = false;
    const failure = failedWhileInactive.current;
    failedWhileInactive.current = null;
    if (failure) handleFailureLatest.current(failure.missing);
  }, [active]);

  const fail = useCallback(
    (reason: FailReason) => {
      setStatus("failed");
      // Native image errors may contain signed URLs. Log identifiers and a safe reason only.
      if (__DEV__) console.warn("photo.viewer.load_failed", { photoId, reason });
    },
    [photoId],
  );

  const stopStallTimer = useCallback(() => {
    if (stallTimer.current) clearTimeout(stallTimer.current);
    stallTimer.current = null;
  }, []);

  const startStallTimer = useCallback(() => {
    stopStallTimer();
    stallTimer.current = setTimeout(() => fail("timeout"), STALL_MS);
  }, [fail, stopStallTimer]);

  // A neighbour downloads without a deadline; the timer starts when it becomes current.
  useEffect(() => {
    if (!active || status !== "loading" || refreshing) return;
    startStallTimer();
    return stopStallTimer;
  }, [active, status, attempt, refreshing, sources.copy, startStallTimer, stopStallTimer]);

  const retry = async () => {
    if (pending.current || !mounted.current) return;
    pending.current = true;
    renewed.current = true;
    setRefreshing(true);
    try {
      // Renew the signature as well as remounting the image; the old URL may have expired.
      const links = await onRetry();
      if (!mounted.current) return;
      setRenewedLinks(links || null);
      setAttempt((current) => current + 1);
      setStatus("loading");
    } catch {
      if (mounted.current) fail("refresh_error");
    } finally {
      pending.current = false;
      if (mounted.current) setRefreshing(false);
    }
  };

  const handleFailure = (missing: boolean) => {
    if (sources.copy && missing) {
      copyMissing.current = true;
      setSources({ ...sources, copy: undefined });
      return;
    }
    if (renewed.current) {
      fail("image_error");
      return;
    }
    setStatus("loading");
    void retry();
  };
  useLayoutEffect(() => {
    handleFailureLatest.current = handleFailure;
  });

  // Once per time the network comes back: a photo that fails again waits for the next one.
  useEffect(() => {
    if (!isOnline) {
      wasOffline.current = true;
      return;
    }
    if (!wasOffline.current) return;
    wasOffline.current = false;
    if (status !== "failed") return;
    if (!active) {
      failedWhileInactive.current = { missing: false };
      return;
    }
    renewed.current = false;
    handleFailureLatest.current(false);
  }, [isOnline, status, active]);

  const onError = ({ error }: { error: string }) => {
    if (pending.current || !mounted.current) return;
    const missing = isMissingPicture(error);
    if (active) handleFailure(missing);
    else failedWhileInactive.current = { missing };
  };

  return {
    status,
    isOnline,
    attempt,
    refreshing,
    retry,
    source: sources.copy
      ? { uri: sources.copy, cacheKey: displayCacheKey(photoId) }
      : { uri: sources.original, cacheKey: originalCacheKey(photoId) },
    isCopy: Boolean(sources.copy),
    thumbnailUri: sources.thumbnail,
    // Each chunk that arrives restarts the current frame's stall timer.
    onProgress: () => {
      if (active && status === "loading" && !refreshing) startStallTimer();
    },
    onDisplay: () => {
      failedWhileInactive.current = null;
      // The original loads with a link as old as the copy's, so the copy isn't
      // expired but missing. A new photo's may not be written yet, so the next
      // visit asks for it again.
      if (copyMissing.current && !sources.copy && !copiesMayBeLate(photo)) giveUpOnImage(displayCacheKey(photoId));
      copyMissing.current = false;
      setStatus("loaded");
    },
    onError,
  };
};
