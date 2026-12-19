import { Photo, PhotoStatus, Prisma } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import { UPLOAD_URL_TTL_SECONDS } from "./photos.constants";

/** A PENDING photo row to reserve, with the key its uploader's app gave the file, if it sent one. */
export type UploadReservationRow = Prisma.PhotoCreateManyInput & { id: string; addedById: string };

/** A PENDING photo the caller can upload to, and for how much longer. */
export type UploadReservation = Pick<Photo, "id" | "s3Key" | "contentType" | "sizeBytes"> & {
  urlSecondsLeft: number;
};

const urlSecondsLeft = ({ createdAt }: Photo): number =>
  Math.floor((createdAt.getTime() - Date.now()) / 1000) + UPLOAD_URL_TTL_SECONDS;

/**
 * The photos earlier requests reserved for these files, by request key. The
 * same files asked for again get them back, so their space is taken once.
 *
 * One whose upload URL has run out is deleted here, to be reserved anew: in the
 * same transaction, so its space never counts twice. A key that names another
 * file, or a photo that is already in an event, is refused. Keys belong to the
 * person who sent them: one batch is one person's.
 */
export const reservedEarlier = async (
  tx: Prisma.TransactionClient,
  rows: UploadReservationRow[],
): Promise<Map<string, UploadReservation>> => {
  const asked = new Map(rows.flatMap((row) => (row.requestKey ? [[row.requestKey, row] as const] : [])));
  if (asked.size === 0) return new Map();

  const photos = await tx.photo.findMany({
    where: { addedById: rows[0].addedById, requestKey: { in: [...asked.keys()] } },
  });
  const expired: string[] = [];
  const reserved = new Map<string, UploadReservation>();
  for (const photo of photos) {
    const row = asked.get(photo.requestKey!)!;
    const sameFile =
      photo.eventId === row.eventId && photo.contentType === row.contentType && photo.sizeBytes === row.sizeBytes;
    if (!sameFile || photo.status !== PhotoStatus.PENDING) throw new ApiException("UPLOAD_REQUEST_KEY_USED");

    const secondsLeft = urlSecondsLeft(photo);
    if (secondsLeft > 0) reserved.set(photo.requestKey!, { ...photo, urlSecondsLeft: secondsLeft });
    else expired.push(photo.id);
  }
  // Guarded on status: a confirm that made one READY since the read keeps it.
  if (expired.length > 0) await tx.photo.deleteMany({ where: { id: { in: expired }, status: PhotoStatus.PENDING } });
  return reserved;
};
