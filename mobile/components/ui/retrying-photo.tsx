import { onlineManager } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { isExpiredLinkRefusal, isMissingPicture } from "@/lib/missing-picture";
import { isSavedLink } from "@/lib/saved-link";
import { Photo } from "./photo";

/** One copy of a remote photo. Its URL is presigned, so the cache key names it instead. */
export type PhotoVariant = { uri: string; cacheKey?: string };

/**
 * A preview of a remote photo: the copy to show, and what to show instead when
 * that copy can't be had.
 */
export type PhotoPreview = {
  uri?: string;
  cacheKey?: string;
  /**
   * Shown once `uri` turned out not to be there, or when there is no `uri`:
   * the photo itself, when its thumbnail was never written. Never because of a
   * bad network, which a larger picture would only make worse.
   */
  fallback?: PhotoVariant;
  /**
   * The image may still be on its way (a new photo's thumbnail is written a
   * few seconds after upload), so a failed load is tried three more times
   * within 10 seconds. With a `fallback`, that then shows while the image is
   * asked for a few more times over two minutes, and the image takes its
   * place once it loads. Without `mayBeLate`, it is tried once more: one
   * failure can be an expired link or a dropped request as easily as a
   * missing image. Defaults to true.
   */
  mayBeLate?: boolean;
};

type RetryingPhotoProps = Omit<ComponentProps<typeof Photo>, "source" | "onError"> & PhotoPreview;

// New uploads can be listed before their derivative is written. Keep retries bounded.
const RETRY_DELAYS_MS = [1500, 3000, 5000] as const;

/**
 * Then, for a late image with a fallback to show meanwhile, a few slower
 * tries over two minutes: a busy image worker can take longer than the quick
 * tries, and the copy is worth having once it is there.
 */
const WITH_FALLBACK_DELAYS_MS = [...RETRY_DELAYS_MS, 10_000, 20_000, 30_000, 60_000] as const;

/** An image kept away by a bad network (with a fallback) or by an expired link is asked for at these waits, and then goes on at the last one. */
const BAD_NETWORK_DELAYS_MS = WITH_FALLBACK_DELAYS_MS;

/** An image that can't be late is tried once more. */
const SETTLED_DELAYS_MS = RETRY_DELAYS_MS.slice(0, 1);

/** Stored for an image that won't be asked for again this session. */
const GAVE_UP = Number.POSITIVE_INFINITY;

/**
 * Failed loads per image, for the session. Keyed by the image's stable cache
 * key rather than its URL: the API signs URLs anew on every fetch, and a new
 * signature must not start the attempts over. An image that used them all up
 * isn't asked for again, even when its frame remounts. Failures of the network
 * aren't kept here: they say nothing about the image.
 */
const failedLoads = new Map<string, number>();

/** Of those, the ones that left their place empty: neither the image nor a fallback could be had. */
const leftBlank = new Set<string>();
/** Images whose fallback has been on screen, so their place isn't empty even if another copy gave up on them. */
const stoodInFor = new Set<string>();
const askAgainListeners = new Set<() => void>();

/**
 * Asks again for the images that left their place empty, once the person pulls
 * to refresh: a bad connection or a run of expired links looks the same as
 * images that aren't there. Those with a fallback on screen are left alone.
 */
export const askAgainForBlankImages = () => {
  leftBlank.forEach((key) => {
    if (!stoodInFor.has(key)) failedLoads.delete(key);
  });
  leftBlank.clear();
  askAgainListeners.forEach((listener) => listener());
};

/** Images shown this session. They come back from the cache at once, so they fade in only the first time. */
const shown = new Set<string>();

type AttemptProps = Omit<ComponentProps<typeof Photo>, "source" | "recyclingKey" | "onError"> & {
  uri: string;
  cacheKey?: string;
  imageKey: string;
  /** Also told the link that failed. */
  onError: (event: { error: string }, link: string) => void;
};

/**
 * One try at an image, with the link it started with. A list signs its links
 * anew on every fetch; the image behind them is the same, and handing over the
 * new link would load it again and make it blink. The next try takes the
 * newest link.
 */
const Attempt = ({ uri, cacheKey, imageKey, transition, onDisplay, onError, ...props }: AttemptProps) => {
  const [source] = useState({ uri, cacheKey });
  const [fade] = useState(shown.has(imageKey) ? undefined : transition);
  const onShown = () => {
    shown.add(imageKey);
    onDisplay?.();
  };
  return (
    <Photo
      {...props}
      source={source}
      recyclingKey={imageKey}
      transition={fade}
      onDisplay={onShown}
      onError={(event) => onError(event, source.uri)}
    />
  );
};

type RemotePhotoProps = Omit<RetryingPhotoProps, "uri" | "mayBeLate"> & {
  uri: string;
  retryKey: string;
  mayBeLate: boolean;
  /** For a fallback: the image it stands in for. */
  insteadOf?: string;
};

type FallbackPhotoProps = Omit<RetryingPhotoProps, "uri" | "cacheKey" | "fallback" | "mayBeLate"> & {
  fallback: PhotoVariant;
  insteadOf?: string;
};

/**
 * The fallback: the full photo, standing in for a thumbnail.
 *
 * - Low priority, so thumbnails that exist load first.
 * - Decoded at the preview's size, not the photo's (`enforceEarlyResizing` on
 *   iOS; Android downscales by default).
 * - Its failures are counted apart from the photo's own: giving up here must
 *   not blank the same photo where it is asked for on purpose, such as the
 *   viewer or a report, which load it under the same cache key.
 */
const FallbackPhoto = ({ fallback, ...props }: FallbackPhotoProps) => {
  const retryKey = `${fallback.cacheKey ?? fallback.uri}:fallback`;
  const onDisplay = () => {
    if (props.insteadOf) stoodInFor.add(props.insteadOf);
    props.onDisplay?.();
  };
  return (
    <RemotePhoto
      {...props}
      key={retryKey}
      retryKey={retryKey}
      uri={fallback.uri}
      cacheKey={fallback.cacheKey}
      mayBeLate
      priority="low"
      enforceEarlyResizing
      onDisplay={onDisplay}
    />
  );
};

/** Out of sight and out of the layout: a late image asked for while its fallback shows. */
const HIDDEN = { position: "absolute", width: 1, height: 1, opacity: 0 } as const;

const RemotePhoto = ({ uri, cacheKey, retryKey, mayBeLate, fallback, insteadOf, ...props }: RemotePhotoProps) => {
  const [failures, setFailures] = useState(() => failedLoads.get(retryKey) ?? 0);
  /** Failures in a row that were an expired link's, or the network's while a fallback would be there. */
  const [unreached, setUnreached] = useState(0);
  /** The first link that was refused for being expired. */
  const expiredLink = useRef<string>(undefined);
  const [waiting, setWaiting] = useState(false);
  const [offline, setOffline] = useState(false);
  // A late image's out-of-sight try loaded: it is shown over the fallback,
  // which stays until the image is on screen.
  const [found, setFound] = useState(false);
  const [shown, setShown] = useState(false);
  const delays = !mayBeLate ? SETTLED_DELAYS_MS : fallback ? WITH_FALLBACK_DELAYS_MS : RETRY_DELAYS_MS;
  // Past the quick tries, the fallback shows while the image is still asked for.
  const late = fallback && failures > RETRY_DELAYS_MS.length && failures < GAVE_UP;

  const delay = unreached
    ? BAD_NETWORK_DELAYS_MS[Math.min(unreached, BAD_NETWORK_DELAYS_MS.length) - 1]
    : delays[failures - 1];

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setWaiting(false), delay);
    return () => clearTimeout(timer);
  }, [waiting, delay]);

  // Asked for again at once, with its waits from the beginning, when the person
  // asks or the phone reconnects. What the storage said of the image still counts.
  useEffect(() => {
    const again = () => {
      // Loading or on screen: starting over would make it blink.
      if (!waiting && !unreached && failures < GAVE_UP) return;
      const learned = failedLoads.get(retryKey) ?? 0;
      if (!unreached && failures === learned) return;
      setUnreached(0);
      setFailures(learned);
      setWaiting(false);
    };
    askAgainListeners.add(again);
    const stopWatchingNetwork = onlineManager.subscribe((online) => online && again());
    return () => {
      askAgainListeners.delete(again);
      stopWatchingNetwork();
    };
  }, [failures, unreached, waiting, retryKey]);

  // Asked for again once the phone has a network, and a link to ask with.
  useEffect(() => {
    if (!offline) return;
    const retry = () => {
      if (onlineManager.isOnline() && !isSavedLink(uri)) setOffline(false);
    };
    retry();
    return onlineManager.subscribe(retry);
  }, [offline, uri]);

  const onError = ({ error }: { error: string }, link = uri) => {
    // Without a network a failed load says nothing about the image: it isn't
    // counted, so the preview neither gives up for the session nor goes on to
    // download the full photo once the network is back. Nor does a photo from
    // the list saved on this phone, until the API's answer brings its link.
    if (!onlineManager.isOnline() || isSavedLink(uri)) {
      setOffline(true);
      return;
    }
    const missing = isMissingPicture(error);
    // An expired link is waited out until the list is signed again. If another
    // link was refused before it, it is the phone's clock that is wrong.
    const expired =
      isExpiredLinkRefusal(error, link) && (expiredLink.current === undefined || expiredLink.current === link);
    if (expired) expiredLink.current = link;
    if (expired || (fallback && !missing)) {
      setUnreached(unreached + 1);
      setWaiting(true);
      return;
    }
    setUnreached(0);
    // An image that can't be late isn't coming by waiting long for it, but
    // it gets one more try: by then the link may be signed again.
    const next = failures + 1 > delays.length ? GAVE_UP : failures + 1;
    if (missing) failedLoads.set(retryKey, next);
    if (next === GAVE_UP && !fallback) {
      leftBlank.add(retryKey);
      if (insteadOf) {
        leftBlank.add(insteadOf);
        stoodInFor.delete(insteadOf);
      }
    }
    setFailures(next);
    setWaiting(next !== GAVE_UP);
  };

  // A late image that turns up replaces its fallback, from the cache it just filled.
  const onFound = () => setFound(true);

  // Only an image on screen resets the tries, so one that loads out of sight
  // but then fails can't start them over.
  const onShown: typeof props.onDisplay = () => {
    failedLoads.delete(retryKey);
    setUnreached(0);
    setShown(true);
    props.onDisplay?.();
  };

  const onFoundError = (event: { error: string }) => {
    setFound(false);
    setShown(false);
    onError(event);
  };

  if (failures >= GAVE_UP) {
    // The same shape as the late branch, so a fallback already on screen stays mounted.
    return fallback ? (
      <>
        <FallbackPhoto {...props} fallback={fallback} insteadOf={retryKey} />
        {null}
      </>
    ) : null;
  }
  if (late) {
    return (
      <>
        {shown ? null : <FallbackPhoto {...props} fallback={fallback} insteadOf={retryKey} />}
        {found ? (
          // Over the fallback, in the same place, and kept mounted once the
          // fallback goes, so nothing blinks.
          <Photo
            {...props}
            key="found"
            source={{ uri, cacheKey }}
            recyclingKey={retryKey}
            className={`${props.className ?? ""} absolute inset-0`.trim()}
            onDisplay={onShown}
            onError={onFoundError}
          />
        ) : waiting || offline ? null : (
          <Photo
            key={failures}
            testID={props.testID && `${props.testID}-late`}
            source={{ uri, cacheKey }}
            style={HIDDEN}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            onLoad={onFound}
            onError={onError}
          />
        )}
      </>
    );
  }
  if (waiting || offline) return null;
  return <Attempt {...props} key={failures} uri={uri} cacheKey={cacheKey} imageKey={retryKey} onError={onError} />;
};

/**
 * Retry this exact image only, then show its `fallback` if it has one. When
 * both fail, render nothing and leave the parent's placeholder visible.
 */
export const RetryingPhoto = ({ uri, cacheKey, fallback, mayBeLate = true, ...props }: RetryingPhotoProps) => {
  if (uri) {
    return (
      <RemotePhoto
        key={cacheKey ?? uri}
        retryKey={cacheKey ?? uri}
        uri={uri}
        cacheKey={cacheKey}
        mayBeLate={mayBeLate}
        fallback={fallback}
        {...props}
      />
    );
  }
  return fallback ? <FallbackPhoto {...props} fallback={fallback} /> : null;
};

/** Whether an image turned out not to be there this session, so that it isn't asked for again. */
export const gaveUpOnImage = (cacheKey: string) => (failedLoads.get(cacheKey) ?? 0) >= GAVE_UP;

/** Don't ask for this image again this session: it isn't there. */
export const giveUpOnImage = (cacheKey: string) => {
  failedLoads.set(cacheKey, GAVE_UP);
};
