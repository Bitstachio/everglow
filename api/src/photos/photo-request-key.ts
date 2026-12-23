import { Photo, PhotoStatus, Prisma } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import {
  addRequestKeys,
  earlierRequestKeys,
  forgetRequestKeys,
  hashRequestDetails,
  REQUEST_KEY_SCOPES,
} from "src/common/request-keys/request-keys";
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

const urlSecondsLeft = ({ createdAt }: Photo): number =>
  Math.floor((createdAt.getTime() - Date.now()) / 1000) + UPLOAD_URL_TTL_SECONDS;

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
  // From here on nobody confirms or deletes them: one deleted a moment ago is gone, not taken.
  if (photoIds.length > 0) {
    await tx.$executeRaw`SELECT 1 FROM "Photo" WHERE "id" = ANY (${photoIds}::uuid[]) FOR UPDATE`;
  }
  const photos = new Map(
    photoIds.length > 0
      ? (await tx.photo.findMany({ where: { id: { in: photoIds } } })).map((photo) => [photo.id, photo] as const)
      : [],
  );

  const gone: string[] = [];
  const expired: [string, Photo][] = [];
  const reserved = new Map<string, UploadReservation>();
  for (const [key, { detailsHash, resourceId }] of keys) {
    const photo = resourceId ? photos.get(resourceId) : undefined;
    if (!photo) {
      gone.push(key);
      continue;
    }
    if (detailsHash !== hashFile(asked.get(key)!) || photo.status !== PhotoStatus.PENDING) {
      throw new ApiException("UPLOAD_REQUEST_KEY_USED");
    }

    const secondsLeft = urlSecondsLeft(photo);
    if (secondsLeft > 0) reserved.set(key, { ...photo, urlSecondsLeft: secondsLeft });
    else expired.push([key, photo]);
  }
  await forgetRequestKeys(tx, userId, SCOPE, gone);

  if (expired.length > 0) {
    // The hourly cleanup reads createdAt as when the URL was signed, so it leaves the photo alone for the new URL's life.
    await tx.photo.updateMany({
      where: { id: { in: expired.map(([, { id }]) => id) } },
      data: { createdAt: new Date() },
    });
    for (const [key, photo] of expired) reserved.set(key, { ...photo, urlSecondsLeft: UPLOAD_URL_TTL_SECONDS });
  }
  return reserved;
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
