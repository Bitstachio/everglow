import "server-only";
import { apiSend } from "@/lib/api/client";
import type { EventLoss } from "@/lib/api/events";
import type {
  PlatformModerationControllerLiftReviewData as LiftReview,
  PlatformModerationControllerRestoreEventData as RestoreEvent,
  PlatformModerationControllerSuspendEventData as SuspendEvent,
  PlatformModerationControllerSuspendUserData as SuspendUser,
  PlatformModerationControllerUnsuspendUserData as UnsuspendUser,
} from "@/lib/api/generated";
import { apiPath } from "@/lib/api/path";

/**
 * Hides an event's content from its members and makes it read-only. Doing it twice changes nothing. `loss` is what the
 * page said goes with it. Without one, the API refuses when anything would.
 */
export const suspendEvent = (eventId: string, loss?: EventLoss): Promise<void> =>
  apiSend({
    method: "POST",
    path: apiPath<SuspendEvent>({ url: "/api/v2/admin/events/{eventId}/suspend", path: { eventId } }),
    ...(loss && { body: { shown: { loss } } satisfies SuspendEvent["body"] }),
  });

/** Ends an event's suspension and its review, and dismisses the open reports about the event itself. */
export const restoreEvent = (eventId: string, shown: RestoreEvent["body"]["shown"]): Promise<void> =>
  apiSend({
    method: "POST",
    path: apiPath<RestoreEvent>({ url: "/api/v2/admin/events/{eventId}/restore", path: { eventId } }),
    body: { shown } satisfies RestoreEvent["body"],
  });

/** Lets people join an event under review and add to it again. Its reports stay as they are. */
export const endReview = (eventId: string, shown: LiftReview["body"]["shown"]): Promise<void> =>
  apiSend({
    method: "POST",
    path: apiPath<LiftReview>({ url: "/api/v2/admin/events/{eventId}/lift-review", path: { eventId } }),
    body: { shown } satisfies LiftReview["body"],
  });

/** Shuts an account out, and suspends the events it organizes alone. Doing it twice changes nothing. */
export const suspendAccount = (userId: string): Promise<void> =>
  apiSend({
    method: "POST",
    path: apiPath<SuspendUser>({ url: "/api/v2/admin/users/{userId}/suspend", path: { userId } }),
  });

/** Lets an account in again, out of the suspension that the page showed. The events suspended with it stay so. */
export const liftSuspension = (userId: string, suspendedAt: string): Promise<void> =>
  apiSend({
    method: "POST",
    path: apiPath<UnsuspendUser>({ url: "/api/v2/admin/users/{userId}/unsuspend", path: { userId } }),
    body: { shown: { suspendedAt } } satisfies UnsuspendUser["body"],
  });
