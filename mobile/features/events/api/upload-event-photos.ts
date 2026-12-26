import { photosControllerConfirmUploads, photosControllerCreateUploadUrls } from "@/lib/api/generated";
import type { ConfirmPhotoResultDto, UploadFileDto, UploadSlotResponseDto } from "@/lib/api/generated";
import { unwrapEnvelope } from "@/lib/api/envelope";
import { getErrorCode, isApiError, isConnectionError } from "@/lib/api/errors";
import { PUT_ALREADY_LANDED_STATUS, WRITE_ONCE_HEADERS } from "@/lib/api/upload-file";
import { runPooled } from "@/lib/run-pooled";
import { File, UploadTask, UploadType } from "expo-file-system";

/** The API's `MAX_UPLOAD_BATCH_SIZE`: files per mint and per confirm. */
export const PHOTO_UPLOAD_BATCH_SIZE = 20;

/** The API's `MAX_PHOTO_SIZE_BYTES`: a larger photo can't be added (08.5). */
export const MAX_PHOTO_SIZE_BYTES = 25 * 1024 * 1024;

/** PUTs in flight at once inside a batch. */
const PUT_CONCURRENCY = 4;

/** 429s waited out per batch before the upload gives up. */
const MAX_RATE_LIMIT_WAITS = 3;

/** The API always sends Retry-After on a 429 (`docs/rate-limiting.md`); this covers a proxy that drops it. */
const DEFAULT_RETRY_AFTER_SECONDS = 5;

export type EventPhotoFile = {
  uri: string;
  contentType: UploadFileDto["contentType"];
  /** The exact length of the file's bytes: the upload URL is signed for it. */
  sizeBytes: number;
  /**
   * Names this file to the API. Asking for its upload link again, because the
   * answer was lost, then gets the same reservation instead of a second one
   * (`docs/uploads.md`). A file queued by an older app version has none.
   */
  requestKey?: string;
  /** Check this prior reservation before minting another after interruption. */
  resumePhotoId?: string;
};

/**
 * Why a file did not make it onto the roll (08.4–08.8):
 * - connection: the request never got an answer; retrying can work
 * - refused: storage or the API turned the file down; retrying can work
 * - noRoom: the roll ran out of room (EVENT_STORAGE_LIMIT_REACHED)
 * - closed: the gallery closed while it was sending (EVENT_GALLERY_CLOSED)
 * - interrupted: the app stopped mid-upload; set when the queue is restored, and
 *   Retry reconciles its reservation before minting again
 * - missing: the local file can no longer be read; it can only be removed
 * - cantAdd: the API refused these bytes for good (PHOTO_REJECTED_MATCHES_REMOVED_IMAGE);
 *   it can only be removed, and nothing more is said about why
 * - cancelled: "Cancel the rest" stopped it
 * - expired: its upload link ran out before its turn came (a slow batch, or
 *   the app in the background), so nothing was sent; it goes back in line for
 *   a fresh link
 * - removed: the person can't add to the roll anymore: taken off it, made a
 *   viewer, or the roll is gone (the bare 403 `FORBIDDEN` these endpoints give
 *   someone with no access to the event, `VIEWER_CANNOT_UPLOAD`, or the API's
 *   404 `NOT_FOUND`); nothing more can land on it
 */
export type EventPhotoFailure =
  | "removed"
  | "connection"
  | "refused"
  | "noRoom"
  | "closed"
  | "interrupted"
  | "missing"
  | "cantAdd"
  | "cancelled"
  | "expired";

/**
 * What happened to one file, by its index in the list passed in. `inEvent`
 * means the uploader already has these bytes on the roll (a DUPLICATE
 * verdict): the API discarded this copy, and `photoId` is the frame kept,
 * when the verdict names it.
 */
export type EventPhotoUpdate =
  | { kind: "sending"; bytesSent: number }
  | { kind: "uploaded"; photoId: string }
  | { kind: "inEvent"; photoId?: string }
  | { kind: "failed"; reason: EventPhotoFailure };

type EventPhotoUploadResult = {
  total: number;
  /** Photos confirmed READY and now in the gallery. */
  uploaded: number;
  /** Why the upload stopped before trying every file, or null when it tried them all. */
  error: unknown;
};

/** PUTs a file's bytes to its slot, reporting bytes sent. Rejects when the PUT fails. */
export type PutEventPhoto = (
  file: EventPhotoFile,
  slot: UploadSlotResponseDto,
  options: { onBytes: (bytesSent: number) => void; signal?: AbortSignal },
) => Promise<void>;

type UploadEventPhotosOptions = {
  onFile?: (index: number, update: EventPhotoUpdate) => void;
  /**
   * A batch's slots were minted: each file's photo id, before any bytes are
   * sent. The API lists a batch's photos newest first by id, so this is
   * enough to place them on the sheet where they'll land.
   */
  onMinted?: (minted: { index: number; photoId: string }[]) => void;
  /** Aborting stops the files in flight and leaves the rest unsent. */
  signal?: AbortSignal;
  /** Aborts all API work when the owning session ends, including landed-file confirmation. */
  requestSignal?: AbortSignal;
  /** Waits out a 429; replaced in tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Sends one file; replaced in tests. */
  put?: PutEventPhoto;
};

const checkAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new Error("Upload cancelled");
};

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    checkAborted(signal);
    const finish = () => {
      signal?.removeEventListener("abort", abort);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(new Error("Upload cancelled"));
    };
    signal?.addEventListener("abort", abort, { once: true });
  });

/** Thrown when the PUT got an answer and it was a refusal, so it isn't a lost connection. */
class RefusedUpload extends Error {}
class MissingUploadFile extends Error {}
/** Thrown before a PUT whose link has run out: nothing was sent, so a fresh link can take its place. */
class ExpiredUploadLink extends Error {}

/**
 * Streams the file from disk with byte progress. iOS keeps the transfer going
 * while the app is in the background, so leaving the roll doesn't stop it.
 * The URL writes its key once (`If-None-Match: *`): a 412 means an earlier
 * attempt already landed these bytes, so confirm can go ahead.
 */
export const putEventPhoto: PutEventPhoto = async (file, slot, { onBytes, signal }) => {
  if (slot.expiresAt && Date.parse(slot.expiresAt) <= Date.now()) throw new ExpiredUploadLink("Upload link expired");
  const source = new File(file.uri);
  if (source.exists === false) throw new MissingUploadFile("Local photo is no longer available");
  // The URL is signed for an exact Content-Length: bytes that changed since
  // they were measured would be refused by storage anyway.
  if (source.size !== file.sizeBytes) throw new RefusedUpload("File changed since it was measured");

  const task = new UploadTask(source, slot.uploadUrl, {
    httpMethod: "PUT",
    sessionType: "background",
    uploadType: UploadType.BINARY_CONTENT,
    headers: { "Content-Type": file.contentType, ...WRITE_ONCE_HEADERS },
    mimeType: file.contentType,
    onProgress: ({ bytesSent }) => onBytes(bytesSent),
    signal,
  });
  const result = await task.uploadAsync();
  if (result.status === PUT_ALREADY_LANDED_STATUS) return;
  if (result.status < 200 || result.status >= 300) throw new RefusedUpload(`Storage refused (${result.status})`);
};

const failureFor = (error: unknown): EventPhotoFailure => {
  const code = getErrorCode(error);
  if (code === "EVENT_GALLERY_CLOSED") return "closed";
  if (code === "EVENT_STORAGE_LIMIT_REACHED") return "noRoom";
  // Mint and confirm tell someone with no access to the event nothing more
  // than FORBIDDEN, a member made a viewer VIEWER_CANNOT_UPLOAD, and NOT_FOUND
  // once the event is gone. Retry can't change any of them, so the photos are
  // dropped and the person is told once. The membership codes are the ones
  // join and leave use, kept in case these endpoints ever say more. Only the
  // API's own codes count: a 404 from something in between (a proxy, a
  // deploy) is a refusal that Retry can get past.
  if (
    code === "FORBIDDEN" ||
    code === "VIEWER_CANNOT_UPLOAD" ||
    code === "NOT_FOUND" ||
    code === "REMOVED_FROM_EVENT" ||
    code === "NOT_A_MEMBER"
  )
    return "removed";
  if (error instanceof ExpiredUploadLink) return "expired";
  if (error instanceof MissingUploadFile) return "missing";
  if (error instanceof RefusedUpload) return "refused";
  if (isApiError(error)) return isConnectionError(error) ? "connection" : "refused";
  // A PUT or fetch that never got an answer.
  return "connection";
};

// The spec documents these responses as one object, but both endpoints return
// one entry per file (EV-112).
const toList = <T>(raw: T | T[] | null | undefined): T[] => (Array.isArray(raw) ? raw : raw ? [raw] : []);

/**
 * The API stamps expiresAt with its own clock. This moves it onto the phone's
 * clock by the response's Date header, so a phone set an hour ahead doesn't
 * take a fresh link for a dead one. Without the header the check is left to
 * storage, which refuses a link that has really run out.
 */
const onPhoneClock = (slots: UploadSlotResponseDto[], serverDate: unknown): UploadSlotResponseDto[] => {
  const serverNow = typeof serverDate === "string" ? Date.parse(serverDate) : Number.NaN;
  const phoneNow = Date.now();
  return slots.map((slot) => {
    const expiresAt = Date.parse(slot.expiresAt);
    if (Number.isNaN(expiresAt)) return slot;
    if (Number.isNaN(serverNow)) return { ...slot, expiresAt: "" };
    return { ...slot, expiresAt: new Date(phoneNow + (expiresAt - serverNow)).toISOString() };
  });
};

/**
 * Mints one slot per file. A reservation conflict means concurrent batches for
 * this gallery kept colliding, so the batch is retried once; a 429 is waited
 * out. A key the API has for a photo already on the roll can't get a link. Only
 * a file that had a reservation before can have one, so those go once more
 * without their keys, and confirm finds the copy; the others keep theirs, or
 * their earlier reservations would count a second time. Should that still be
 * refused, the whole batch goes once without keys. Everything else, a full or
 * closed gallery included, is thrown.
 */
const mintSlots = async (
  eventId: string,
  files: EventPhotoFile[],
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
  signal?: AbortSignal,
  requestSignal?: AbortSignal,
): Promise<UploadSlotResponseDto[]> => {
  let conflictRetried = false;
  // Who still sends a key: everyone, then the files that weren't reserved before, then no one.
  const keyed = (reservedBefore: boolean) =>
    files.some((file) => file.requestKey && Boolean(file.resumePhotoId) === reservedBefore);
  const keyless: ((file: EventPhotoFile) => boolean)[] = [
    ...(keyed(true) && keyed(false) ? [(file: EventPhotoFile) => Boolean(file.resumePhotoId)] : []),
    () => true,
  ];
  let dropKey = (_file: EventPhotoFile) => false;
  let rateLimitWaits = 0;

  for (;;) {
    checkAborted(signal);
    checkAborted(requestSignal);
    try {
      const { data, headers } = await photosControllerCreateUploadUrls({
        path: { eventId },
        body: {
          files: files.map((file) => ({
            contentType: file.contentType,
            sizeBytes: file.sizeBytes,
            ...(file.requestKey && !dropKey(file) ? { requestKey: file.requestKey } : {}),
          })),
        },
        signal: requestSignal ?? signal,
        throwOnError: true,
      });
      return onPhoneClock(toList(unwrapEnvelope(data)), (headers as Record<string, unknown> | undefined)?.date);
    } catch (error) {
      checkAborted(signal);
      checkAborted(requestSignal);
      if (getErrorCode(error) === "STORAGE_RESERVATION_CONFLICT" && !conflictRetried) {
        conflictRetried = true;
        continue;
      }
      const next = keyless.shift();
      if (getErrorCode(error) === "UPLOAD_REQUEST_KEY_USED" && next) {
        dropKey = next;
        continue;
      }
      if (next) keyless.unshift(next);
      if (isApiError(error) && error.status === 429 && rateLimitWaits < MAX_RATE_LIMIT_WAITS) {
        rateLimitWaits += 1;
        await sleep((error.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS) * 1000, signal);
        continue;
      }
      throw error;
    }
  }
};

type ConfirmOutcome = {
  results: ConfirmPhotoResultDto[];
  /** Photos the API refused for good: they can't be added (PHOTO_REJECTED_MATCHES_REMOVED_IMAGE). */
  cantAdd: Set<string>;
};

const REMOVED_IMAGE_CODE = "PHOTO_REJECTED_MATCHES_REMOVED_IMAGE";

/**
 * Confirm is idempotent, so a lost response is retried once. Ids it cannot
 * confirm count as failed. A 422 PHOTO_REJECTED_MATCHES_REMOVED_IMAGE
 * discarded the refused uploads and left the rest pending
 * (`docs/uploads.md`): the retry gives the rest their verdicts, and the
 * refused ones now answer NOT_FOUND.
 */
const confirmSlots = async (eventId: string, photoIds: string[], signal?: AbortSignal): Promise<ConfirmOutcome> => {
  const confirm = async () => {
    checkAborted(signal);
    const { data } = await photosControllerConfirmUploads({
      path: { eventId },
      body: { photoIds },
      signal,
      throwOnError: true,
    });
    return toList(unwrapEnvelope(data));
  };

  let firstError: unknown;
  try {
    return { results: await confirm(), cantAdd: new Set() };
  } catch (error) {
    firstError = error;
  }
  const results = await confirm();
  const cantAdd = new Set(
    getErrorCode(firstError) === REMOVED_IMAGE_CODE
      ? results.filter((result) => result.status === "NOT_FOUND").map((result) => result.photoId)
      : [],
  );
  return { results, cantAdd };
};

/**
 * A DUPLICATE verdict is final whether or not it names the frame kept: the
 * copy is discarded, and sending it again would only be refused again.
 */
const isInEvent = (result: ConfirmPhotoResultDto | undefined): result is ConfirmPhotoResultDto =>
  result?.status === "DUPLICATE";

/**
 * Uploads event photos in batches of PHOTO_UPLOAD_BATCH_SIZE, one batch after
 * another (`docs/uploads.md`): mint the batch, PUT each file, and confirm files
 * as they land, so each is in the event without waiting for the rest. Every file ends with one `uploaded`, `inEvent` or `failed` update. A file
 * that fails its PUT or confirm is reported and the rest go on; a mint that
 * fails after its retries stops the upload, since every later batch would be
 * refused the same way (a full or closed gallery).
 */
const uploadFreshEventPhotos = async (
  eventId: string,
  files: EventPhotoFile[],
  { onFile, onMinted, signal, requestSignal, sleep = defaultSleep, put = putEventPhoto }: UploadEventPhotosOptions = {},
): Promise<EventPhotoUploadResult> => {
  const total = files.length;
  let uploaded = 0;
  const failFrom = (start: number, reason: EventPhotoFailure) => {
    for (let index = start; index < total; index += 1) onFile?.(index, { kind: "failed", reason });
  };

  for (let start = 0; start < total; start += PHOTO_UPLOAD_BATCH_SIZE) {
    if (signal?.aborted) {
      failFrom(start, "cancelled");
      return { total, uploaded, error: null };
    }
    const batch = files.slice(start, start + PHOTO_UPLOAD_BATCH_SIZE);

    let slots: UploadSlotResponseDto[];
    try {
      slots = await mintSlots(eventId, batch, sleep, signal, requestSignal);
    } catch (error) {
      failFrom(start, signal?.aborted || requestSignal?.aborted ? "cancelled" : failureFor(error));
      return { total, uploaded, error };
    }
    onMinted?.(slots.slice(0, batch.length).map((slot, offset) => ({ index: start + offset, photoId: slot.photoId })));

    // Sent, and not confirmed yet.
    const landed = new Map<string, number>();
    let confirming = false;
    let confirmError: unknown = null;
    // One request at a time: what lands during it goes with the next.
    const confirmLanded = async () => {
      if (confirming) return;
      confirming = true;
      while (landed.size > 0 && !requestSignal?.aborted) {
        const group = new Map(landed);
        landed.clear();
        try {
          const { results, cantAdd } = await confirmSlots(eventId, [...group.keys()], requestSignal);
          const verdicts = new Map(results.map((result) => [result.photoId, result]));
          for (const [photoId, index] of group) {
            const verdict = verdicts.get(photoId);
            if (verdict?.status === "READY") {
              uploaded += 1;
              onFile?.(index, { kind: "uploaded", photoId });
            } else if (isInEvent(verdict)) onFile?.(index, { kind: "inEvent", photoId: verdict.existingPhotoId });
            else onFile?.(index, { kind: "failed", reason: cantAdd.has(photoId) ? "cantAdd" : "refused" });
          }
          confirmError = null;
        } catch (error) {
          for (const index of group.values()) onFile?.(index, { kind: "failed", reason: failureFor(error) });
          confirmError = error;
        }
      }
      confirming = false;
    };

    const confirms: Promise<void>[] = [];
    await runPooled(
      batch.map((file, offset) => async () => {
        const index = start + offset;
        const slot = slots[offset];
        if (signal?.aborted) {
          onFile?.(index, { kind: "failed", reason: "cancelled" });
          return;
        }
        if (!slot) {
          onFile?.(index, { kind: "failed", reason: "refused" });
          return;
        }
        try {
          onFile?.(index, { kind: "sending", bytesSent: 0 });
          await put(file, slot, { onBytes: (bytesSent) => onFile?.(index, { kind: "sending", bytesSent }), signal });
        } catch (error) {
          onFile?.(index, { kind: "failed", reason: signal?.aborted ? "cancelled" : failureFor(error) });
          return;
        }
        landed.set(slot.photoId, index);
        // Not waited for here, so the next file starts at once.
        confirms.push(confirmLanded());
      }),
      PUT_CONCURRENCY,
    );
    await Promise.all(confirms);

    // The last confirm got no answer or a refusal, so the next batch would too.
    if (confirmError !== null) {
      failFrom(start + batch.length, failureFor(confirmError));
      return { total, uploaded, error: confirmError };
    }
  }

  return { total, uploaded, error: null };
};

/** Reconcile an interrupted reservation first: confirm is idempotent, mint is not. */
export const uploadEventPhotos = async (
  eventId: string,
  files: EventPhotoFile[],
  options: UploadEventPhotosOptions = {},
): Promise<EventPhotoUploadResult> => {
  const pending: number[] = [];
  let uploaded = 0;
  const resumed = files.flatMap((file, index) => (file.resumePhotoId ? [{ index, photoId: file.resumePhotoId }] : []));
  for (let start = 0; start < resumed.length; start += PHOTO_UPLOAD_BATCH_SIZE) {
    const batch = resumed.slice(start, start + PHOTO_UPLOAD_BATCH_SIZE);
    try {
      checkAborted(options.signal);
      const { results, cantAdd } = await confirmSlots(
        eventId,
        batch.map((item) => item.photoId),
        options.requestSignal ?? options.signal,
      );
      const verdicts = new Map(results.map((result) => [result.photoId, result]));
      for (const { index, photoId } of batch) {
        const result = verdicts.get(photoId);
        const verdict = result?.status;
        if (verdict === "READY") {
          uploaded += 1;
          options.onFile?.(index, { kind: "uploaded", photoId });
        } else if (isInEvent(result)) options.onFile?.(index, { kind: "inEvent", photoId: result.existingPhotoId });
        else if (cantAdd.has(photoId)) options.onFile?.(index, { kind: "failed", reason: "cantAdd" });
        else if (verdict) pending.push(index);
        else options.onFile?.(index, { kind: "failed", reason: "connection" });
      }
    } catch (error) {
      const reason = options.signal?.aborted || options.requestSignal?.aborted ? "cancelled" : failureFor(error);
      for (const { index } of batch) options.onFile?.(index, { kind: "failed", reason });
    }
  }
  files.forEach((file, index) => {
    if (!file.resumePhotoId) pending.push(index);
  });
  const result = await uploadFreshEventPhotos(
    eventId,
    pending.map((index) => files[index]!),
    {
      ...options,
      onFile: (index, update) => options.onFile?.(pending[index]!, update),
      onMinted: (slots) => options.onMinted?.(slots.map((slot) => ({ ...slot, index: pending[slot.index]! }))),
    },
  );
  return { ...result, total: files.length, uploaded: uploaded + result.uploaded };
};
