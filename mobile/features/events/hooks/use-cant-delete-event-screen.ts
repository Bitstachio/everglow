import { useAuth } from "@/context/auth-context";
import { useEventOpenReportsQuery } from "@/features/moderation/api/queries";
import { groupOpenReports } from "@/features/moderation/lib/report-groups";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { formatDate } from "@/lib/format-date";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useEventParticipantsQuery, useEventQuery } from "../api/queries";
import { memberRole } from "../lib/event-page";

type BlockerRow = {
  key: string;
  label: string;
  value: string;
  /** The label dims for what only Everglow can settle. */
  muted?: boolean;
  /** The value in full white when the organizer can act on it. */
  lit: boolean;
  onPress?: () => void;
};

/**
 * Why a roll can't be deleted yet. The API deletes a roll only once it has
 * closed (EVENT_STILL_ACTIVE before then), and not while it is under review
 * (EVENT_UNDER_REVIEW) or has open reports (EVENT_HAS_OPEN_REPORTS), so the
 * organizer sees each of those that holds, and what to do about it.
 */
export const useCantDeleteEventScreen = () => {
  const { t } = useTranslation("event");
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;
  const { user } = useAuth();

  const eventQuery = useEventQuery(eventId);
  const participantsQuery = useEventParticipantsQuery(eventId);
  const event = eventQuery.data ?? null;
  const participants = participantsQuery.data ?? [];
  const isLoading = eventQuery.isLoading || participantsQuery.isLoading;
  const isOrganizer = event ? memberRole(event, participants, user?.id) === "organizer" : false;
  const reportsQuery = useEventOpenReportsQuery(eventId, isOrganizer && event?.status !== "SUSPENDED");

  // Only organizers delete a roll, and a closed one is deleted from settings instead.
  const leave = event !== null && !isLoading && (!isOrganizer || event.galleryState === "CLOSED");
  useEffect(() => {
    if (leave) router.back();
  }, [leave, router]);
  const loadFailure = useLoadFailure(
    [eventQuery, participantsQuery],
    event !== null && participantsQuery.data !== undefined,
  );

  const openReports = groupOpenReports(reportsQuery.data ?? [], event?.usage.members ?? 0).reduce(
    (count, group) => count + group.reports.length,
    0,
  );

  const rows: BlockerRow[] = [];
  if (event && event.galleryState !== "CLOSED") {
    rows.push({
      key: "open",
      label: event.galleryState === "OPEN" ? t("cantDelete.stillOpen") : t("cantDelete.notOpenYet"),
      value: event.galleryClosesAt
        ? t("cantDelete.waitUntil", { date: formatDate(event.galleryClosesAt) })
        : t("cantDelete.cutFirst"),
      lit: true,
    });
  }
  if (openReports > 0) {
    rows.push({
      key: "reports",
      label: t("cantDelete.reports", { count: openReports }),
      value: t("cantDelete.checkReports"),
      lit: true,
      onPress: () => {
        if (eventId) router.push({ pathname: "/events/[id]/reports", params: { id: eventId } });
      },
    });
  }
  if (event?.status === "UNDER_REVIEW") {
    rows.push({
      key: "review",
      label: t("cantDelete.underReview"),
      value: t("cantDelete.waitForEverglow"),
      muted: true,
      lit: false,
    });
  }

  return {
    isLoading: isLoading || !event || !isOrganizer,
    loadFailure,
    loadFailedTitle: t("loadFailed"),
    retryingLoad: eventQuery.isFetching || participantsQuery.isFetching,
    onRetryLoad: () => void Promise.all([eventQuery.refetch(), participantsQuery.refetch()]),
    edge: t("settings.title"),
    title: t("cantDelete.title"),
    titleDim: t("cantDelete.titleDim"),
    rows,
    body: t("cantDelete.body"),
    onBack: () => router.back(),
  };
};
