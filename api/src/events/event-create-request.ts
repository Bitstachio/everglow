import { createHash } from "node:crypto";
import { Event, Prisma } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import { CreateEventDto } from "./dto/create-event.dto";
import { eventWithCallerAccessInclude } from "./events.types";

/** A create request's key and whose it is: two people can send the same key. */
export interface CreateRequestId {
  creatorId: string;
  requestKey: string;
}

type CreateEventDetails = Omit<CreateEventDto, "requestKey">;

const hashDetails = ({ title, description, date, timezone, galleryWindowDays }: CreateEventDetails): string =>
  createHash("sha256")
    .update(JSON.stringify([title, description ?? null, date, timezone, galleryWindowDays ?? null]))
    .digest("hex");

/**
 * Takes the request's key for the event about to be created, or returns false
 * when an earlier request has it. Run it first in the transaction that creates
 * the event: a second request at once waits on the primary key until the first
 * one commits (false) or rolls back (the key is free again).
 */
export const claimCreateRequest = async (
  tx: Prisma.TransactionClient,
  request: CreateRequestId,
  details: CreateEventDetails,
): Promise<boolean> => {
  const { count } = await tx.eventCreateRequest.createMany({
    data: [{ ...request, detailsHash: hashDetails(details) }],
    skipDuplicates: true,
  });
  return count > 0;
};

/**
 * The event an earlier request with this key created, as it is now. Refused
 * when the details asked for differ, and when the creator can no longer open
 * the event: it was deleted, or they left it or were removed.
 */
export const eventCreatedBy = async (
  tx: Prisma.TransactionClient,
  request: CreateRequestId,
  details: CreateEventDetails,
): Promise<Event> => {
  const earlier = await tx.eventCreateRequest.findUniqueOrThrow({
    where: { creatorId_requestKey: request },
    include: { event: { include: eventWithCallerAccessInclude(request.creatorId) } },
  });
  if (earlier.detailsHash !== hashDetails(details) || !earlier.event?.eventAccesses.length) {
    throw new ApiException("EVENT_REQUEST_KEY_USED");
  }

  const { eventAccesses, ...event } = earlier.event;
  void eventAccesses;
  return event;
};
