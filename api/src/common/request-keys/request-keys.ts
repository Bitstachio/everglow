import { createHash } from "node:crypto";
import { Prisma } from "generated/prisma/client";

/**
 * What a key protects. Each is one kind of create the app can send again
 * after losing the answer (docs/request-keys.md).
 */
export const REQUEST_KEY_SCOPES = {
  EVENT_CREATE: "EVENT_CREATE",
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
