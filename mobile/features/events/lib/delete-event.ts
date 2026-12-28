import { toCheckCount, type ReportGroup } from "@/features/moderation/lib/report-groups";
import i18n from "@/i18n/instance";
import type { EventResponseDto } from "../types";
import { hasEnded } from "./invite-status";

/**
 * Whether an organizer can delete it already, moderation aside: once it has
 * closed, or once it was ended and no photo is left in it. The storage counts
 * every photo, those still uploading too, as the API does before it deletes.
 */
export const isDeletable = (
  event: Pick<EventResponseDto, "deactivatedAt" | "galleryState" | "status" | "usage">,
): boolean =>
  event.galleryState === "CLOSED" ||
  (hasEnded(event) && event.status !== "SUSPENDED" && Number(event.usage.storageBytes) === 0);

/**
 * Why an event that is over can't be deleted yet, for the row that offers it; null when
 * it can. The API refuses while a report is open (EVENT_HAS_OPEN_REPORTS) or
 * Everglow reviews the event (EVENT_UNDER_REVIEW). Closing hands every open
 * report to Everglow, so often there is nothing left to check here: `needsYou`
 * is only for reports the organizer can still decide.
 */
export const deleteWaitsFor = (
  event: Pick<EventResponseDto, "status">,
  openReports: ReportGroup[],
): { reason: string; opensReports: boolean; needsYou: boolean } | null => {
  if (openReports.length > 0) {
    const toCheck = toCheckCount(openReports);
    const reason =
      toCheck > 0
        ? i18n.t("settings.deleteReports", { ns: "event", count: toCheck })
        : i18n.t("settings.deleteWithEverglow", { ns: "event" });
    return { reason, opensReports: true, needsYou: toCheck > 0 };
  }
  return event.status === "UNDER_REVIEW"
    ? { reason: i18n.t("settings.deleteUnderReview", { ns: "event" }), opensReports: false, needsYou: false }
    : null;
};
