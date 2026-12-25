import "server-only";
import { apiSend } from "@/lib/api/client";
import type {
  PlatformModerationControllerEditEventData as EditEvent,
  PlatformModerationControllerRemoveCoverData as RemoveCover,
} from "@/lib/api/generated";
import { apiPath } from "@/lib/api/path";

/**
 * Sends the title alone, in place of the one the page showed. The dashboard can't see an event's description, so it must
 * not write over it.
 */
export const editTitle = (eventId: string, title: string, shown: string): Promise<void> =>
  apiSend({
    method: "PATCH",
    path: apiPath<EditEvent>({ url: "/api/v2/admin/events/{eventId}", path: { eventId } }),
    body: { title, shown: { title: shown } } satisfies EditEvent["body"],
  });

/** Deletes the cover that the page knew of, and never one that came after it. */
export const removeCover = (eventId: string, coverVersion: string): Promise<void> =>
  apiSend({
    method: "DELETE",
    path: apiPath<RemoveCover>({
      url: "/api/v2/admin/events/{eventId}/cover",
      path: { eventId },
      query: { coverVersion },
    }),
  });
