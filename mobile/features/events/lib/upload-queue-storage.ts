import { Directory, File, Paths } from "expo-file-system";
import { z } from "zod";
import { photoLocationEdits } from "./photo-location";
import type { UploadQueue, UploadItem } from "./upload-queue";

const status = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("waiting") }),
  z.object({ kind: z.literal("sending"), bytesSent: z.number() }),
  z.object({ kind: z.literal("uploaded"), photoId: z.string() }),
  z.object({ kind: z.literal("inEvent"), photoId: z.string().optional() }),
  z.object({
    kind: z.literal("failed"),
    reason: z.enum(["connection", "refused", "noRoom", "closed", "interrupted", "missing", "cantAdd"]),
  }),
  z.object({ kind: z.literal("rejected"), reason: z.enum(["video", "tooLarge"]) }),
]);
const item = z.object({
  key: z.string(),
  name: z.string(),
  uri: z.string(),
  sizeBytes: z.number().nonnegative(),
  contentType: z.enum(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]),
  status,
  requestKey: z.string().optional(),
  minted: z.object({ photoId: z.string(), seq: z.number() }).optional(),
  pickedAt: z.number().optional(),
});
const snapshot = z.object({
  version: z.literal(1),
  queues: z.array(
    z.tuple([
      z.string(),
      z.object({
        items: z.array(item),
        running: z.boolean(),
        closed: z.object({ at: z.string(), landed: z.number() }).nullable(),
      }),
    ]),
  ),
});

const folder = (userId: string) => new Directory(Paths.document, "upload-queue", encodeURIComponent(userId));
const snapshots = (directory: Directory) =>
  directory
    .list()
    .filter((entry): entry is File => entry instanceof File && /^jobs-\d+\.json$/.test(entry.name))
    .sort((a, b) => b.name.localeCompare(a.name));
/** A picked photo's copy, by its name in the account's folder. */
const copyName = (uri: string) => /[^/]*$/.exec(uri)![0];
const isCopy = (name: string) => name.startsWith("picked-");
let revision = Date.now();
const lastSnapshot = new Map<string, string>();

/** New files never replace the last readable snapshot until the write succeeds. */
export const persistUploadQueues = (userId: string, queues: Map<string, UploadQueue>) => {
  const directory = folder(userId);
  directory.create({ intermediates: true, idempotent: true });
  const data = JSON.stringify({
    version: 1,
    queues: [...queues].map(([eventId, queue]) => [
      eventId,
      {
        ...queue,
        items: queue.items.map((file) =>
          file.status.kind === "sending" ? { ...file, status: { kind: "sending", bytesSent: 0 } } : file,
        ),
      },
    ]),
  });
  // Byte progress doesn't warrant a filesystem write on every native callback.
  if (lastSnapshot.get(userId) === data) return;
  revision = Math.max(revision + 1, Date.now());
  const file = new File(directory, `jobs-${revision}.json`);
  file.write(data);
  lastSnapshot.set(userId, data);
  for (const old of snapshots(directory).slice(2)) {
    try {
      old.delete();
    } catch {
      /* A committed snapshot remains usable if old metadata cannot be reclaimed. */
    }
  }
};

/**
 * A stopped JS runtime has no live progress callbacks: files that had started
 * show as interrupted with Retry; files still queued stay waiting.
 */
export const restoreUploadQueues = (userId: string): Map<string, UploadQueue> => {
  const directory = folder(userId);
  if (!directory.exists) return new Map();
  let files: File[];
  try {
    files = snapshots(directory);
  } catch {
    return new Map();
  }
  for (const file of files) {
    try {
      const saved = snapshot.parse(JSON.parse(file.textSync()));
      const restored = new Map<string, UploadQueue>(
        saved.queues.map(([eventId, queue]) => [
          eventId,
          {
            ...queue,
            running: false,
            items: queue.items
              // A copy the roll already had is finished and its file released:
              // saved before its run ended, it would otherwise come back with
              // nothing that could clear it.
              .filter((entry) => entry.status.kind !== "inEvent")
              .filter(
                (entry) =>
                  entry.status.kind === "rejected" ||
                  (entry.status.kind === "failed" && entry.status.reason === "missing") ||
                  isCopy(copyName(entry.uri)),
              )
              // iOS can move the app's folder with an update, so the saved path may
              // be the old one: the copy is in the folder as it is now.
              .map((entry) =>
                isCopy(copyName(entry.uri)) ? { ...entry, uri: new File(directory, copyName(entry.uri)).uri } : entry,
              )
              // A file that never got a reservation never started a PUT: it is
              // still queued and goes by itself. One that did may still be
              // landing in the background, so it waits for Retry (EV-195).
              .map((entry) =>
                entry.status.kind === "sending" || (entry.status.kind === "waiting" && entry.minted)
                  ? { ...entry, status: { kind: "failed" as const, reason: "interrupted" as const } }
                  : entry,
              ),
          },
        ]),
      );
      // Reclaim copies no longer referenced after successful uploads or cancellation.
      // By name: the same file's path can be written in more than one way.
      const retained = new Set(
        [...restored.values()].flatMap((queue) => queue.items.map((entry) => copyName(entry.uri))),
      );
      for (const entry of directory.list()) {
        if (entry instanceof File && isCopy(entry.name) && !retained.has(entry.name)) entry.delete();
      }
      return restored;
    } catch {
      // A process can stop during a write; try the preceding complete snapshot.
    }
  }
  return new Map();
};

/** Takes where it was taken out of the app's copy of a photo. The one in the person's library keeps it. */
const removeLocation = (file: File) => {
  const handle = file.open();
  try {
    const size = handle.size ?? 0;
    const edits = photoLocationEdits((at, length) => {
      // A damaged file can ask for any place and any length, and iOS crashes on numbers too large.
      if (at >= size) return new Uint8Array();
      handle.offset = at;
      return handle.readBytes(Math.max(0, Math.min(length, size - at)));
    });
    for (const { at, bytes } of edits) {
      handle.offset = at;
      handle.writeBytes(bytes);
    }
  } finally {
    handle.close();
  }
};

/**
 * Picker cache files may disappear after termination; retain a copy in private
 * app storage, as picked but for the location.
 */
export const retainUploadFiles = async (userId: string, items: UploadItem[]): Promise<UploadItem[]> => {
  const directory = folder(userId);
  directory.create({ intermediates: true, idempotent: true });
  const created: File[] = [];
  try {
    const retained: UploadItem[] = [];
    for (const entry of items) {
      if (entry.status.kind === "failed" && entry.status.reason === "missing") {
        retained.push({ ...entry, uri: "" });
        continue;
      }
      if (entry.status.kind === "rejected") {
        retained.push(entry);
        continue;
      }
      const file = new File(directory, `${entry.key}.upload`);
      created.push(file);
      await new File(entry.uri).copy(file);
      removeLocation(file);
      retained.push({ ...entry, uri: file.uri });
    }
    return retained;
  } catch (error) {
    for (const file of created) {
      if (file.exists) file.delete();
    }
    throw error;
  }
};

export const releaseUploadFile = (userId: string, uri: string) => {
  const directory = folder(userId);
  if (uri.startsWith(`${directory.uri.replace(/\/+$/, "")}/picked-`)) {
    const file = new File(uri);
    try {
      if (file.exists) file.delete();
    } catch {
      /* Reclaimed on the next restoration. */
    }
  }
};

const openPickFile = (userId: string) => new File(folder(userId), "open-pick.json");

/** Someone is picking photos: a start that still finds the note comes after a pick that never ended. */
export const noteOpenPick = (userId: string) => {
  try {
    folder(userId).create({ intermediates: true, idempotent: true });
    openPickFile(userId).write(JSON.stringify({ openedAt: Date.now() }));
  } catch {
    /* Without it a pick that is cut off is lost without a word. */
  }
};

export const forgetOpenPick = (userId: string) => {
  try {
    const file = openPickFile(userId);
    if (file.exists) file.delete();
  } catch {
    /* The next pick overwrites it. */
  }
};

/** Long after the pick, the news that it was cut off helps nobody. */
const PICK_NEWS_MS = 60 * 60 * 1000;

/** Whether the app was closed behind the picker not long ago. Says so once. */
export const takeCutOffPick = (userId: string): boolean => {
  try {
    const file = openPickFile(userId);
    if (!file.exists) return false;
    const { openedAt } = z.object({ openedAt: z.number() }).parse(JSON.parse(file.textSync()));
    return Date.now() - openedAt < PICK_NEWS_MS;
  } catch {
    return false;
  } finally {
    forgetOpenPick(userId);
  }
};

/** Deliberate sign-out/account deletion discards this account's pending local photos. */
export const removeUploadStorage = (userId: string) => {
  lastSnapshot.delete(userId);
  const directory = folder(userId);
  try {
    if (directory.exists) directory.delete();
  } catch {
    /* Remains scoped to this signed-out account. */
  }
};
