import { Event, Prisma } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import { hashRequestDetails, RequestKeyClaim } from "src/common/request-keys/request-keys";
import { CreateEventDto } from "./dto/create-event.dto";
import { eventWithCallerAccessInclude } from "./events.types";

type CreateEventDetails = Omit<CreateEventDto, "requestKey">;

/** The details a repeat must match. The order is part of the stored hash: don't change it. */
export const hashEventDetails = ({ title, description, date, timezone, galleryWindowDays }: CreateEventDetails) =>
  hashRequestDetails([title, description ?? null, date, timezone, galleryWindowDays ?? null]);

/**
 * The event an earlier request with this key created, as it is now. Refused
 * when the details asked for differ, and when the creator can no longer open
 * the event: it was deleted, or they left it or were removed.
 */
export const eventCreatedBy = async (
  tx: Prisma.TransactionClient,
  creatorId: string,
  earlier: Extract<RequestKeyClaim, { claimed: false }>,
): Promise<Event> => {
  const found =
    earlier.sameDetails && earlier.resourceId
      ? await tx.event.findUnique({
          where: { id: earlier.resourceId },
          include: eventWithCallerAccessInclude(creatorId),
        })
      : null;
  if (!found?.eventAccesses.length) throw new ApiException("EVENT_REQUEST_KEY_USED");

  const { eventAccesses, ...event } = found;
  void eventAccesses;
  return event;
};
