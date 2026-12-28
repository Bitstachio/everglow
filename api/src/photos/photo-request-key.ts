import { Photo, PhotoStatus, Prisma } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import {
  addRequestKeys,
  earlierRequestKeys,
  forgetRequestKeys,
  hashRequestDetails,
  REQUEST_KEY_SCOPES,
} from "src/common/request-keys/request-keys";
import { lockForTransaction } from "src/prisma/advisory-lock";
import { photoCopiesLockKey } from "./photo-copies";
import { UPLOAD_URL_TTL_SECONDS } from "./photos.constants";

/** A PENDING photo row to reserve, with the key its uploader's app gave the file, if it sent one. */
export type UploadReservationRow = Prisma.PhotoCreateManyInput & { id: string; addedById: string; requestKey?: string };

/** The row as the photo table takes it: the key is kept with the request keys. */
export const photoRow = ({ requestKey, ...row }: UploadReservationRow): Prisma.PhotoCreateManyInput => {
  void requestKey;
  return row;
};

/** A PENDING photo the caller can upload to, and for how much longer. */
export type UploadReservation = Pick<Photo, "id" | "s3Key" | "contentType" | "sizeBytes"> & {
  urlSecondsLeft: number;
};

const SCOPE = REQUEST_KEY_SCOPES.UPLOAD_SLOT;

/** The file a key was given for: the same key asked again must name the same one. */
const hashFile = ({ eventId, contentType, sizeBytes }: UploadReservationRow): string =>
  hashRequestDetails([eventId, contentType, sizeBytes]);

const urlSecondsLeft = ({ createdAt }: Photo, now: Date): number =>
  Math.floor((createdAt.getTime() - now.getTime()) / 1000) + UPLOAD_URL_TTL_SECONDS;

/**
 * The photos earlier requests reserved for these files, by request key. The
 * same files asked for again get them back, so their space is taken once.
 * Run it in the reservation's transaction, after its lock, and `keepUploadKeys`
 * for the rows it then inserts.
 *
 * One whose upload URL has run out is renewed: the same photo, with a full new
 * URL. It keeps its row and its storage key, so its space counts once, and a
 * file that did land on that key stays with its photo. A key whose photo is
 * gone (released or swept) is free again. A key that names another file, or a
 * photo that is already in an event, is refused. Keys belong to the person who
 * sent them: one batch is one person's.
 */
export const reservedEarlier = async (
  tx: Prisma.TransactionClient,
  rows: UploadReservationRow[],
): Promise<Map<string, UploadReservation>> => {
  const asked = new Map(rows.flatMap((row) => (row.requestKey ? [[row.requestKey, row] as const] : [])));
  if (asked.size === 0) return new Map();

  const userId = rows[0].addedById;
  const keys = await earlierRequestKeys(tx, userId, SCOPE, [...asked.keys()]);
  const photoIds = [...keys.values()].flatMap(({ resourceId }) => (resourceId ? [resourceId] : []));
  const initialPhotos =
    photoIds.length > 0
      ? new Map((await tx.photo.findMany({ where: { id: { in: photoIds } } })).map((p) => [p.id, p]))
      : new Map<string, Photo>();

  // Validate detailsHash before acquiring any Photo FOR UPDATE locks or renewing
  // expired URLs: a replayed key from another event must fail immediately rather
  // than locking a Photo row outside this event's lock order.
  const gone: string[] = [];
  const matchedIds: string[] = [];
  for (const [key, { detailsHash, resourceId }] of keys) {
    const photo = resourceId ? initialPhotos.get(resourceId) : undefined;
    if (!photo) {
      gone.push(key);
      continue;
    }
    if (detailsHash !== hashFile(asked.get(key)!) || photo.status !== PhotoStatus.PENDING) {
      throw new ApiException("UPLOAD_REQUEST_KEY_USED");
    }
    matchedIds.push(photo.id);
  }

  const now = new Date();
  const photos = await currentPhotos(tx, rows[0], matchedIds, now);

  const reserved = new Map<string, UploadReservation>();
  for (const [key, { resourceId }] of keys) {
    if (!resourceId || !matchedIds.includes(resourceId)) continue;
    const photo = photos.get(resourceId);
    if (!photo) {
      gone.push(key);
      continue;
    }
    if (photo.status !== PhotoStatus.PENDING) {
      throw new ApiException("UPLOAD_REQUEST_KEY_USED");
    }

    reserved.set(key, { ...photo, urlSecondsLeft: urlSecondsLeft(photo, now) });
  }
  await forgetRequestKeys(tx, userId, SCOPE, gone);
  return reserved;
};

/**
 * The photos with these ids as they are now, by id. Those whose upload URL has
 * run out get a full new one.
 *
 * Others may be deleting or confirming the same photos. Every lock is taken in
 * the order they take theirs, so that nobody blocks each other: the event (a
 * delete), the person's confirms in it, then the photos by id (the jobs that
 * remove many).
 */
const currentPhotos = async (
  tx: Prisma.TransactionClient,
  { eventId, addedById }: UploadReservationRow,
  ids: string[],
  now: Date,
): Promise<Map<string, Photo>> => {
  if (ids.length === 0) return new Map();
  const read = async () => new Map((await tx.photo.findMany({ where: { id: { in: ids } } })).map((p) => [p.id, p]));

  await tx.$executeRaw`SELECT 1 FROM "Event" WHERE "id" = ${eventId}::uuid FOR KEY SHARE`;
  const photos = await read();
  const expired = [...photos.values()]
    .filter((photo) => photo.status === PhotoStatus.PENDING && urlSecondsLeft(photo, now) <= 0)
    .map(({ id }) => id);
  if (expired.length === 0) return photos;

  await lockForTransaction(tx, photoCopiesLockKey(eventId, addedById));
  await tx.$executeRaw`SELECT 1 FROM "Photo" WHERE "id" = ANY (${expired}::uuid[]) ORDER BY "id" FOR UPDATE`;
  // The hourly cleanup reads createdAt as when the URL was signed, so it leaves the photo alone for the new URL's life.
  await tx.photo.updateMany({ where: { id: { in: expired }, status: PhotoStatus.PENDING }, data: { createdAt: now } });
  // Read again: one can have been confirmed or deleted while this waited.
  return read();
};

/** Keeps the keys of newly reserved rows, in the same transaction as their insert. */
export const keepUploadKeys = async (tx: Prisma.TransactionClient, added: UploadReservationRow[]): Promise<void> => {
  const keyed = added.filter((row) => row.requestKey);
  if (keyed.length === 0) return;
  await addRequestKeys(
    tx,
    keyed[0].addedById,
    SCOPE,
    keyed.map((row) => ({ key: row.requestKey!, detailsHash: hashFile(row), resourceId: row.id })),
  );
};
