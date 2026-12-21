import { createHash } from "node:crypto";
import { Prisma } from "generated/prisma/client";

/**
 * What a key protects. Each is one kind of create the app can send again
 * after losing the answer (docs/request-keys.md).
 */
export const REQUEST_KEY_SCOPES = {
  EVENT_CREATE: "EVENT_CREATE",
  UPLOAD_SLOT: "UPLOAD_SLOT",
} as const;

export type RequestKeyScope = (typeof REQUEST_KEY_SCOPES)[keyof typeof REQUEST_KEY_SCOPES];

/** A key, whose it is and what it protects: two people, or two kinds of create, can use the same key. */
export interface RequestKeyId {
  userId: string;
  scope: RequestKeyScope;
  key: string;
}

/** What an earlier request with the key left: what it made, and whether it asked for the same. */
export type RequestKeyClaim = { claimed: true } | { claimed: false; resourceId: string | null; sameDetails: boolean };

/** The SHA-256 of what was asked for, in a fixed order. Only the hash is stored. */
export const hashRequestDetails = (details: readonly unknown[]): string =>
  createHash("sha256").update(JSON.stringify(details)).digest("hex");

/**
 * Takes the key for what this request is about to create, or says what an
 * earlier request with it left. Call it first in the transaction that creates
 * the thing, and `recordRequestKeyResource` once it exists: a second request
 * at once waits on the primary key until the first one commits (not claimed)
 * or rolls back (claimed, since the key is free again).
 */
export const claimRequestKey = async (
  tx: Prisma.TransactionClient,
  id: RequestKeyId,
  detailsHash: string,
): Promise<RequestKeyClaim> => {
  const { count } = await tx.requestKey.createMany({ data: [{ ...id, detailsHash }], skipDuplicates: true });
  if (count > 0) return { claimed: true };

  const earlier = await tx.requestKey.findUniqueOrThrow({ where: { userId_scope_key: id } });
  return { claimed: false, resourceId: earlier.resourceId, sameDetails: earlier.detailsHash === detailsHash };
};

/** Ties a claimed key to the row it made, in the same transaction. */
export const recordRequestKeyResource = async (
  tx: Prisma.TransactionClient,
  id: RequestKeyId,
  resourceId: string,
): Promise<void> => {
  await tx.requestKey.update({ where: { userId_scope_key: id }, data: { resourceId } });
};

/** A key and what it made, for a create that takes several keys at once. */
export interface RequestKeyEntry {
  key: string;
  detailsHash: string;
  resourceId: string;
}

/**
 * What earlier requests with these keys left, by key, for a create that takes
 * several keys at once. Run it in a Serializable transaction, with
 * `addRequestKeys` for the keys it didn't find: a request with one of the same
 * keys at once then fails with a serialization failure, to be retried, instead
 * of creating twice.
 */
export const earlierRequestKeys = async (
  tx: Prisma.TransactionClient,
  userId: string,
  scope: RequestKeyScope,
  keys: string[],
): Promise<Map<string, { detailsHash: string; resourceId: string | null }>> => {
  const found = await tx.requestKey.findMany({ where: { userId, scope, key: { in: keys } } });
  return new Map(found.map(({ key, detailsHash, resourceId }) => [key, { detailsHash, resourceId }]));
};

/** Saves keys with what they made, in the transaction that made it (see `earlierRequestKeys`). */
export const addRequestKeys = async (
  tx: Prisma.TransactionClient,
  userId: string,
  scope: RequestKeyScope,
  entries: RequestKeyEntry[],
): Promise<void> => {
  if (entries.length === 0) return;
  await tx.requestKey.createMany({ data: entries.map((entry) => ({ userId, scope, ...entry })) });
};

/** Frees keys whose row is gone, so they can make a new one. */
export const forgetRequestKeys = async (
  tx: Prisma.TransactionClient,
  userId: string,
  scope: RequestKeyScope,
  keys: string[],
): Promise<void> => {
  if (keys.length === 0) return;
  await tx.requestKey.deleteMany({ where: { userId, scope, key: { in: keys } } });
};
