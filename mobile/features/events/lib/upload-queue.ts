import { onAccountCleared, type AccountClearedReason } from "@/lib/account-cleared";
import { keepScreenOn } from "@/lib/keep-screen-on";
import NetInfo from "@react-native-community/netinfo";
import { useSyncExternalStore } from "react";
import { summarizeQueue } from "./upload-queue-view";
import { retainCompletedQueueRows } from "./upload-queue-session";
import {
  persistUploadQueues,
  restoreUploadQueues,
  removeUploadStorage,
  releaseUploadFile,
} from "./upload-queue-storage";
import type { PhotoResponseDto } from "../types";
import {
  uploadEventPhotos,
  type EventPhotoFailure,
  type EventPhotoFile,
  type EventPhotoUpdate,
} from "../api/upload-event-photos";

/**
 * The queue (08.2–08.8): the photos someone picked for a roll, from the moment
 * they're chosen until they're on the sheet. It lives outside any screen, so
 * leaving the roll doesn't stop an upload, and the queue screen and the sheet
 * read the same state.
 */

/**
 * - waiting: not sent yet
 * - sending: bytes on their way
 * - uploaded: confirmed and on the roll; `listed` once the roll's own list has
 *   shown it, so it is counted but not drawn a second time
 * - inEvent: this person already had these bytes on the roll, so the API kept
 *   that frame (`photoId`) and discarded this copy; nothing to retry
 * - failed: sent but didn't make it, and why
 * - rejected: never sent: a video, or over 25 MB (08.5)
 */
export type UploadStatus =
  | { kind: "waiting" }
  | { kind: "sending"; bytesSent: number }
  | { kind: "uploaded"; photoId: string; listed?: true }
  | { kind: "inEvent"; photoId?: string }
  | { kind: "failed"; reason: Exclude<EventPhotoFailure, "cancelled" | "removed" | "expired"> }
  | { kind: "rejected"; reason: "video" | "tooLarge" };

export type UploadItem = EventPhotoFile & {
  key: string;
  /** The file's name in the library, for example "IMG_2231". */
  name: string;
  status: UploadStatus;
  /** Once its upload URL is minted: its photo id, and which mint it came from (later mints are newer). */
  minted?: { photoId: string; seq: number };
  /** When it was put in the queue, so what waits is sent in the order it was picked. */
  pickedAt?: number;
};

export type UploadQueue = {
  items: UploadItem[];
  running: boolean;
  /** Pause if durable state cannot be written; never send unrecorded jobs. */
  storageError?: boolean;
  /** The gallery refused a batch for being closed (08.8): when, and how many had landed by then. */
  closed: { at: string; landed: number } | null;
};

const EMPTY_QUEUE: UploadQueue = { items: [], running: false, closed: null };

const queues = new Map<string, UploadQueue>();
const sessions = new Map<string, { snapshot: UploadQueue }>();
let activeUserId: string | null = null;
const controllers = new Map<string, AbortController>();
// Separate from Cancel the rest: sign-out also aborts API requests and confirmation.
const requestControllers = new Map<string, AbortController>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const retryAttempts = new Map<string, number>();
let connected = true;
const clearRetry = (eventId: string) => {
  clearTimeout(retryTimers.get(eventId));
  retryTimers.delete(eventId);
};
/** Refreshes the roll once a run ends: its photos and storage changed. */
const settlers = new Map<string, () => Promise<unknown>>();
const listeners = new Set<() => void>();
/** Told about byte progress too, many times a second, so only what draws one file's progress listens here. */
const progressListeners = new Set<() => void>();
/** Told when a roll stopped taking this account's photos for good, and how many it dropped. */
const droppedListeners = new Set<(dropped: { eventId: string; count: number }) => void>();
/** Told once when everything someone picked for an event is in it, and how many photos that was. */
const arrivedListeners = new Set<(arrived: { eventId: string; count: number }) => void>();
/** The ids of the photos in the event from what someone is adding now, until all of it is there. */
const arrived = new Map<string, Set<string>>();
/** The local file of each photo this phone added, so its frame never blanks while the roll's copy loads. */
const localFiles = new Map<string, string>();

export const ownsUploadQueues = (userId: string) => activeUserId === userId;

export const localFileFor = (photoId: string): string | undefined => localFiles.get(photoId);

/** Counts mints across every roll, so a later batch always sorts as newer. */
let mintSeq = 0;

const emit = (onlyProgress = false) => {
  for (const [eventId, session] of sessions) {
    session.snapshot = retainCompletedQueueRows(session.snapshot, getQueue(eventId));
  }
  if (!onlyProgress) listeners.forEach((listener) => listener());
  progressListeners.forEach((listener) => listener());
};

const subscribeTo = (set: Set<() => void>) => (listener: () => void) => {
  set.add(listener);
  return () => {
    set.delete(listener);
  };
};

const subscribe = subscribeTo(listeners);
const subscribeToProgress = subscribeTo(progressListeners);

export const getQueue = (eventId: string): UploadQueue => queues.get(eventId) ?? EMPTY_QUEUE;

export const getQueueSession = (eventId: string): UploadQueue => sessions.get(eventId)?.snapshot ?? getQueue(eventId);

/** Focus owns this visit's completed rows; blur discards history without cancelling jobs. */
export const openQueueSession = (eventId: string) => {
  const session = { snapshot: getQueue(eventId) };
  sessions.set(eventId, session);
  emit();
  return () => {
    if (sessions.get(eventId) !== session) return;
    sessions.delete(eventId);
    emit();
  };
};

const setQueue = (eventId: string, update: (queue: UploadQueue) => UploadQueue, durable = true) => {
  let next = update(getQueue(eventId));
  if (durable) delete next.storageError;
  try {
    if (durable && activeUserId) {
      const snapshot = new Map(queues);
      snapshot.set(eventId, next);
      persistUploadQueues(activeUserId, snapshot);
    }
  } catch {
    controllers.get(eventId)?.abort();
    requestControllers.get(eventId)?.abort();
    next = {
      ...next,
      storageError: true,
      items: next.items.map((item) =>
        item.status.kind === "waiting" || item.status.kind === "sending"
          ? { ...item, status: { kind: "failed", reason: "refused" } }
          : item,
      ),
    };
  }
  if (next.items.length === 0 && !next.running && next.closed === null && !next.storageError) queues.delete(eventId);
  else queues.set(eventId, next);
  // Only a file's next whole percent is written without saving the queue.
  emit(!durable);
};

const mapItems = (eventId: string, map: (item: UploadItem) => UploadItem | null, durable = true) =>
  setQueue(
    eventId,
    (queue) => ({
      ...queue,
      items: queue.items.map(map).filter((item): item is UploadItem => item !== null),
    }),
    durable,
  );

const wholePercent = (bytesSent: number, sizeBytes: number) =>
  sizeBytes > 0 ? Math.floor((Math.min(bytesSent, sizeBytes) / sizeBytes) * 100) : 0;

const noteArrived = (eventId: string, photoId: string) =>
  arrived.set(eventId, (arrived.get(eventId) ?? new Set()).add(photoId));

/** A photo that was deleted is no longer one of those that arrived. */
export const noteDeleted = (eventId: string, photoId: string) => {
  arrived.get(eventId)?.delete(photoId);
};

const applyUpdate = (eventId: string, key: string, update: EventPhotoUpdate) => {
  if (getQueue(eventId).storageError) return;
  const previous = getQueue(eventId).items.find((item) => item.key === key);
  // Native byte callbacks arrive many times a second. Only a new whole percent
  // reaches the screen, and none of them rewrites the durable queue.
  if (
    update.kind === "sending" &&
    previous?.status.kind === "sending" &&
    wholePercent(update.bytesSent, previous.sizeBytes) === wholePercent(previous.status.bytesSent, previous.sizeBytes)
  )
    return;
  const durable = update.kind !== "sending" || previous?.status.kind !== "sending";
  // Taken off the roll or made a viewer while these waited, or the roll is
  // gone: they can never land, so the queue goes as it does after leaving, and
  // the person is told how many photos didn't make it.
  if (update.kind === "failed" && update.reason === "removed") {
    // Photos already on the roll, sent or kept from an earlier copy, aren't lost.
    const count = getQueue(eventId).items.filter(
      (item) => item.status.kind !== "uploaded" && item.status.kind !== "inEvent",
    ).length;
    forgetQueue(eventId);
    if (count > 0) droppedListeners.forEach((listener) => listener({ eventId, count }));
    return;
  }
  if (update.kind === "failed" && update.reason === "closed") {
    setQueue(eventId, (queue) => ({
      ...queue,
      closed: queue.closed ?? {
        at: new Date().toISOString(),
        landed: queue.items.filter((item) => item.status.kind === "uploaded").length,
      },
    }));
  }
  if ((update.kind === "uploaded" || update.kind === "inEvent") && update.photoId) noteArrived(eventId, update.photoId);
  mapItems(
    eventId,
    (item) => {
      if (item.key !== key) return item;
      if (update.kind === "sending") return { ...item, status: { kind: "sending", bytesSent: update.bytesSent } };
      if (update.kind === "uploaded") {
        localFiles.set(update.photoId, item.uri);
        return { ...item, status: { kind: "uploaded", photoId: update.photoId } };
      }
      // The roll already has this frame: the picked copy has nothing left to send.
      if (update.kind === "inEvent") {
        if (activeUserId) releaseUploadFile(activeUserId, item.uri);
        return { ...item, status: { kind: "inEvent", photoId: update.photoId } };
      }
      // A cancelled file leaves the queue: it was never on the roll.
      if (update.reason === "cancelled" || update.reason === "removed") {
        if (activeUserId) releaseUploadFile(activeUserId, item.uri);
        return null;
      }
      // Its link ran out before a byte was sent: it goes back in line with its
      // reservation, which the next pass confirms (releasing it, since nothing
      // landed) before minting a fresh link.
      if (update.reason === "expired") return { ...item, status: { kind: "waiting" } };
      return { ...item, status: { kind: "failed", reason: update.reason } };
    },
    durable,
  );
};

const isInEvent = ({ status }: UploadItem) => status.kind === "uploaded" || status.kind === "inEvent";

/** Says that someone's photos are in the event, unless one of them isn't: it failed, or can't be added. */
const tellIfAllArrived = (eventId: string) => {
  const queue = getQueue(eventId);
  const count = arrived.get(eventId)?.size ?? 0;
  if (count === 0 || queue.closed || queue.storageError || !queue.items.every(isInEvent)) return;
  arrived.delete(eventId);
  arrivedListeners.forEach((listener) => listener({ eventId, count }));
};

/**
 * Sends whatever is waiting, until nothing is, then refreshes the roll.
 * Offline it doesn't start: the files stay waiting, nothing is minted, and
 * they go once the connection is back (`resumeQueued`).
 */
const run = async (eventId: string) => {
  if (getQueue(eventId).running || !connected) return;
  const controller = new AbortController();
  controllers.set(eventId, controller);
  const requests = new AbortController();
  requestControllers.set(eventId, requests);
  const isCurrent = () => controllers.get(eventId) === controller;
  setQueue(eventId, (queue) => ({ ...queue, running: true }));
  const letSleep = keepScreenOn();

  try {
    for (;;) {
      // Offline by now: what was picked meanwhile stays waiting, with nothing minted.
      if (!isCurrent() || controller.signal.aborted || !connected) break;
      // The queue lists the latest pick first; what waits goes oldest pick first,
      // so photos land on the roll in the order they were picked.
      const waiting = getQueue(eventId)
        .items.filter((item) => item.status.kind === "waiting")
        .map((item, index) => ({ item, index }))
        .sort((a, b) => (a.item.pickedAt ?? 0) - (b.item.pickedAt ?? 0) || a.index - b.index)
        .map(({ item }) => item);
      if (waiting.length === 0) break;
      await uploadEventPhotos(
        eventId,
        waiting.map(({ uri, contentType, sizeBytes, requestKey, minted }) => ({
          uri,
          contentType,
          sizeBytes,
          requestKey,
          resumePhotoId: minted?.photoId,
        })),
        {
          signal: controller.signal,
          requestSignal: requests.signal,
          onMinted: (minted) => {
            if (!isCurrent()) return;
            mintSeq += 1;
            const seq = mintSeq;
            const ids = new Map(
              minted.flatMap(({ index, photoId }) => {
                const item = waiting[index];
                return item ? [[item.key, photoId] as const] : [];
              }),
            );
            mapItems(eventId, (item) => {
              const photoId = ids.get(item.key);
              return photoId ? { ...item, minted: { photoId, seq } } : item;
            });
          },
          onFile: (index, update) => {
            const item = waiting[index];
            if (!item || !isCurrent()) return;
            // One landed, so the connection works: the next drop gets its own tries.
            if (update.kind === "uploaded") retryAttempts.delete(eventId);
            applyUpdate(eventId, item.key, update);
          },
        },
      );
    }
  } finally {
    letSleep();
    // A cleared account's run must never settle, restart or overwrite a later run.
    if (!isCurrent()) return;
    // After "Cancel the rest" the others never went, so there's nothing to say about all of them.
    if (controller.signal.aborted) arrived.delete(eventId);
    else tellIfAllArrived(eventId);
    let refreshed = false;
    try {
      await settlers.get(eventId)?.();
      refreshed = true;
    } catch {
      // Keep confirmed frames visible locally until a later refresh succeeds.
    }
    if (!isCurrent()) return;
    controllers.delete(eventId);
    requestControllers.delete(eventId);
    // Uploaded photos are in the gallery now, as are the ones it already had;
    // what's left is what needs a word.
    if (queues.has(eventId)) {
      setQueue(eventId, (queue) => ({
        ...queue,
        running: false,
        // A copy of a frame the roll already had has nothing to wait for: it
        // goes whether or not the refresh worked, since nothing later would
        // clear it and its row has no Retry or Remove.
        items: queue.items.filter(
          (item) => item.status.kind !== "inEvent" && !(refreshed && item.status.kind === "uploaded"),
        ),
      }));
      // Photos picked while the roll was refreshing found it still running; they go now.
      if (getQueue(eventId).items.some((item) => item.status.kind === "waiting")) void run(eventId);
      else if (
        connected &&
        getQueue(eventId).items.some((item) => item.status.kind === "failed" && item.status.reason === "connection")
      ) {
        const attempt = retryAttempts.get(eventId) ?? 0;
        const delay = [1000, 3000, 10000][attempt];
        if (delay !== undefined) {
          clearRetry(eventId);
          retryAttempts.set(eventId, attempt + 1);
          retryTimers.set(
            eventId,
            setTimeout(() => {
              retryTimers.delete(eventId);
              if (connected) retryQueue(eventId, ["connection"], true);
            }, delay),
          );
        }
      }
    }
  }
};

let watchingConnection = false;

type ConnectionState = { isConnected: boolean | null; isInternetReachable?: boolean | null };

/**
 * No network at all, which is when the queue doesn't try. A network the phone
 * hasn't vouched for (`isInternetReachable` false) is still tried: that
 * reading is wrong often enough, on Wi-Fi the OS hasn't validated, that going
 * by it would keep photos from being sent at all.
 */
const hasNetwork = (state: ConnectionState) => state.isConnected !== false;

/** A network the phone says reaches the internet: when it turns true, what didn't take goes again. */
const isReachable = (state: ConnectionState) => hasNetwork(state) && state.isInternetReachable !== false;

let reachable = true;

let lastPickedAt = 0;

/**
 * With a connection: files picked offline, or left waiting when the app
 * stopped, start sending, and files that didn't take because the connection
 * dropped go again, whether or not their queue has other files waiting or
 * sending.
 */
const resumeQueued = () => {
  for (const [eventId, queue] of queues) {
    if (queue.storageError) continue;
    if (queue.items.some((item) => item.status.kind === "failed" && item.status.reason === "connection")) {
      retryAttempts.delete(eventId);
      retryQueue(eventId, ["connection"], true);
    } else if (!queue.running && queue.items.some((item) => item.status.kind === "waiting")) void run(eventId);
  }
};

/** Takes a NetInfo reading; returns whether the connection just came back. */
const noteConnection = (state: ConnectionState): boolean => {
  const online = hasNetwork(state);
  const reaches = isReachable(state);
  const back = (online && !connected) || (reaches && !reachable);
  const changed = online !== connected;
  connected = online;
  reachable = reaches;
  if (changed) emit();
  return back;
};

const watchConnection = () => {
  if (watchingConnection) return;
  watchingConnection = true;
  NetInfo.addEventListener((state) => {
    if (noteConnection(state)) resumeQueued();
  });
};

/** Calls back when a roll refuses this account's photos for good (see `removed`). */
export const onPhotosDropped = (listener: (dropped: { eventId: string; count: number }) => void) => {
  droppedListeners.add(listener);
  return () => {
    droppedListeners.delete(listener);
  };
};

/** Calls back when all the photos someone picked for an event are in it. */
export const onPhotosArrived = (listener: (arrived: { eventId: string; count: number }) => void) => {
  arrivedListeners.add(listener);
  return () => {
    arrivedListeners.delete(listener);
  };
};

/** Whether the queue can send now. Offline, picked photos wait in the queue instead. */
export const isQueueOnline = () => connected;

export const useQueueOnline = (): boolean => useSyncExternalStore(subscribe, isQueueOnline);

/**
 * The most that may wait on this phone for a connection, across every roll:
 * each waiting file is a private copy on disk until it lands.
 */
export const OFFLINE_QUEUE_LIMIT = { files: 200, bytes: 2 * 1024 ** 3 };

/** Still holding a local copy that hasn't reached the roll. */
const holdsCopy = ({ status }: UploadItem) =>
  status.kind === "waiting" ||
  status.kind === "sending" ||
  (status.kind === "failed" && status.reason !== "missing" && status.reason !== "cantAdd");

/** Whether these picks fit beside what already waits, within `OFFLINE_QUEUE_LIMIT`. */
export const fitsOfflineQueue = (items: UploadItem[]): boolean => {
  const queued = [...[...queues.values()].flatMap((queue) => queue.items), ...items].filter(holdsCopy);
  const bytes = queued.reduce((sum, item) => sum + item.sizeBytes, 0);
  return queued.length <= OFFLINE_QUEUE_LIMIT.files && bytes <= OFFLINE_QUEUE_LIMIT.bytes;
};

/** Puts picked photos in the queue and starts sending the ones that can go. */
export const addToQueue = (eventId: string, items: UploadItem[], settle: () => Promise<unknown>) => {
  watchConnection();
  settlers.set(eventId, settle);
  // Later than any earlier pick, even one made in the same millisecond.
  lastPickedAt = Math.max(Date.now(), lastPickedAt + 1);
  const pickedAt = lastPickedAt;
  // Nothing of an earlier pick is left to send or to retry: these are counted from one again.
  const { items: earlier, running } = getQueue(eventId);
  if (!running && earlier.every(isInEvent)) arrived.delete(eventId);
  setQueue(eventId, (queue) => ({
    ...queue,
    items: [...items.map((item) => ({ ...item, pickedAt })), ...queue.items],
  }));
  void run(eventId);
};

/** Sends the files that didn't take again. Connection, refusal and interruption can work a second time. */
export const retryQueue = (
  eventId: string,
  reasons: UploadRetryReason[] = ["connection", "refused", "interrupted"],
  automatic = false,
  key?: string,
) => {
  clearRetry(eventId);
  if (!automatic) retryAttempts.delete(eventId);
  mapItems(eventId, (item) =>
    (key === undefined || item.key === key) &&
    item.status.kind === "failed" &&
    (reasons as string[]).includes(item.status.reason)
      ? // Reconcile the prior reservation before minting again.
        { ...item, status: { kind: "waiting" } }
      : item,
  );
  void run(eventId);
};

export type UploadRetryReason = "connection" | "refused" | "interrupted";

/** "Cancel the rest": stops what's sending and drops what hasn't gone. */
export const cancelQueue = (eventId: string) => {
  clearRetry(eventId);
  retryAttempts.delete(eventId);
  controllers.get(eventId)?.abort();
  mapItems(eventId, (item) => {
    if (item.status.kind !== "waiting" && !(item.status.kind === "failed" && item.status.reason === "connection"))
      return item;
    if (activeUserId) releaseUploadFile(activeUserId, item.uri);
    return null;
  });
};

/**
 * After leaving a roll: nothing more can land on it, so its queue stops without
 * settling and is forgotten, on disk too. A slot already minted is released by
 * the API's sweeper.
 */
export const forgetQueue = (eventId: string) => {
  clearRetry(eventId);
  retryAttempts.delete(eventId);
  controllers.get(eventId)?.abort();
  controllers.delete(eventId);
  requestControllers.get(eventId)?.abort();
  requestControllers.delete(eventId);
  settlers.delete(eventId);
  sessions.delete(eventId);
  arrived.delete(eventId);
  const userId = activeUserId;
  if (userId) getQueue(eventId).items.forEach((item) => releaseUploadFile(userId, item.uri));
  if (queues.delete(eventId) && userId) {
    try {
      persistUploadQueues(userId, queues);
    } catch {
      // The next write of any queue leaves this one out.
    }
  }
  emit();
};

/** Takes one file off the queue: a rejected one (08.5), or one that won't go. */
export const removeFromQueue = (eventId: string, key: string) => {
  mapItems(eventId, (item) => {
    if (item.key !== key) return item;
    if (activeUserId) releaseUploadFile(activeUserId, item.uri);
    return null;
  });
  if (!getQueue(eventId).items.some((item) => item.status.kind === "failed" && item.status.reason === "connection")) {
    clearRetry(eventId);
    retryAttempts.delete(eventId);
  }
};

/** 08.8 "Ok": the files the closed roll refused leave the queue. */
export const dismissClosed = (eventId: string) =>
  setQueue(eventId, (queue) => ({
    ...queue,
    closed: null,
    items: queue.items.filter((item) => !(item.status.kind === "failed" && item.status.reason === "closed")),
  }));

/**
 * Nothing one account picked may carry on for the next. Every clear stops the
 * work in memory; only a deliberate sign-out (or a deleted account) removes the
 * account's files and queue on disk. After an expired session they wait, scoped
 * to that account, and come back as interrupted with Retry when it signs in.
 */
export const clearUploadQueues = (reason: AccountClearedReason = "signedOut") => {
  const oldUserId = activeUserId;
  activeUserId = null;
  retryTimers.forEach(clearTimeout);
  retryTimers.clear();
  retryAttempts.clear();
  controllers.forEach((controller) => controller.abort());
  controllers.clear();
  requestControllers.forEach((controller) => controller.abort());
  requestControllers.clear();
  settlers.clear();
  queues.clear();
  sessions.clear();
  arrived.clear();
  localFiles.clear();
  if (oldUserId && reason === "signedOut") removeUploadStorage(oldUserId);
  emit();
};

/** Restore only the authenticated account; queued files resume, interrupted ones wait for explicit Retry. */
export const activateUploadQueues = (userId: string, settle: (eventId: string) => Promise<unknown>) => {
  if (activeUserId === userId) return;
  // Not a sign-out: another account's queue stays on disk, scoped to it.
  clearUploadQueues("sessionExpired");
  activeUserId = userId;
  for (const [eventId, queue] of restoreUploadQueues(userId)) {
    queues.set(eventId, queue);
    mintSeq = Math.max(mintSeq, ...queue.items.map((item) => item.minted?.seq ?? 0));
    settlers.set(eventId, () => settle(eventId));
  }
  watchConnection();
  emit();
  // What was queued before the app stopped goes by itself once the phone says it can.
  void Promise.resolve()
    .then(() => NetInfo.fetch())
    .then((state) => {
      if (activeUserId !== userId) return;
      noteConnection(state);
      if (connected) resumeQueued();
    })
    .catch(() => undefined);
};

/** A completed server photo wins over a stale local failure after a lost response. */
export const reconcileQueuePhotos = (eventId: string, photos: Pick<PhotoResponseDto, "id">[]) => {
  const ready = new Set(photos.map((photo) => photo.id));
  const queue = getQueue(eventId);
  if (!queue.items.some((entry) => entry.minted && ready.has(entry.minted.photoId))) return;
  mapItems(eventId, (entry) => {
    if (
      !entry.minted ||
      !ready.has(entry.minted.photoId) ||
      entry.status.kind === "sending" ||
      entry.status.kind === "waiting"
    )
      return entry;
    // Still sending the rest: it stays, so "7 of 20" doesn't start over.
    if (entry.status.kind === "uploaded" && queue.running)
      return { ...entry, status: { ...entry.status, listed: true } };
    // It counted as failed, but it arrived.
    if (entry.status.kind === "failed") noteArrived(eventId, entry.minted.photoId);
    localFiles.set(entry.minted.photoId, entry.uri);
    const session = sessions.get(eventId);
    if (session) {
      const photoId = entry.minted.photoId;
      session.snapshot = {
        ...session.snapshot,
        items: session.snapshot.items.map((item) =>
          item.key === entry.key ? { ...entry, status: { kind: "uploaded", photoId } } : item,
        ),
      };
    }
    return null;
  });
};

export const releaseLocalFile = (photoId: string) => {
  const uri = localFiles.get(photoId);
  if (uri && activeUserId) releaseUploadFile(activeUserId, uri);
  localFiles.delete(photoId);
};

onAccountCleared(clearUploadQueues);

/**
 * An event's queue. It doesn't re-render as bytes go out, only when a file or
 * the queue changes state: `useUploadProgress` is for what draws the progress.
 */
export const useUploadQueue = (eventId: string | undefined): UploadQueue =>
  useSyncExternalStore(subscribe, () => (eventId ? getQueue(eventId) : EMPTY_QUEUE));

export const useUploadQueueSession = (eventId: string | undefined): UploadQueue =>
  useSyncExternalStore(subscribe, () => (eventId ? getQueueSession(eventId) : EMPTY_QUEUE));

/** Photos of every event that aren't added yet but still could be: signing out drops them. */
const unsentPhotoCount = () =>
  [...queues.values()].map(summarizeQueue).reduce((sum, { inFlight, retryable }) => sum + inFlight + retryable, 0);

export const useUnsentPhotoCount = (): number => useSyncExternalStore(subscribe, unsentPhotoCount);

/** One file of the queue with how much of it has been sent, kept up to date while it sends. */
export const useUploadProgress = (eventId: string | undefined, item: UploadItem): UploadItem =>
  useSyncExternalStore(subscribeToProgress, () =>
    eventId && item.status.kind === "sending"
      ? (getQueue(eventId).items.find(({ key }) => key === item.key) ?? item)
      : item,
  );
