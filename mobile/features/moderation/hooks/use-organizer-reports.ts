import type { EventResponseDto } from "@/features/events/types";
import { useEventOpenReportsQuery } from "../api/queries";
import { groupOpenReports, toCheckCount } from "../lib/report-groups";

/**
 * An event's open reports for the organizer looking at it, and how many wait for
 * them. The dot on the event's menu, the menu's rows and the settings all read
 * this, so they never disagree. The API leaves out reports about the caller and
 * their own photos, so nothing here can hint at one.
 */
export const useOrganizerReports = (event: EventResponseDto | null, { enabled = true } = {}) => {
  // A suspended event is read-only (EVENT_SUSPENDED), so nothing waits there. The
  // answer kept from before a demotion or a suspension doesn't count either.
  const canReview = event?.accessLevel === "ORGANIZER" && event.status !== "SUSPENDED";
  const query = useEventOpenReportsQuery(event?.id, canReview && enabled);
  const groups = event && canReview ? groupOpenReports(query.data ?? [], event.usage.members) : [];
  return {
    canReview,
    groups,
    toCheck: toCheckCount(groups),
    refresh: async () => {
      if (canReview) await query.refetch();
    },
  };
};
