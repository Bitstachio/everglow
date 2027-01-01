import {
  useCantOpenEvent,
  useEventParticipantsQuery,
  useEventPhotosQuery,
  useEventQuery,
} from "@/features/events/api/queries";
import { useMayShowPhotos } from "@/features/events/api/refusals";
import { useReloadForNewPeople } from "@/features/events/hooks/use-reload-for-new-people";
import { formatEventMoment } from "@/features/events/lib/event-clock";
import { inviteState } from "@/features/events/lib/invite-status";
import { knownPhotoCount } from "@/features/events/lib/leave-event";
import { useAuth } from "@/context/auth-context";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useTellIfLeft } from "@/hooks/use-tell-if-left";
import { useWhenInFront } from "@/hooks/use-when-in-front";
import { getErrorCode, getErrorMessage, isConnectionError } from "@/lib/api/errors";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useResolveReportMutation } from "../api/mutations";
import { useEventOpenReportsQuery } from "../api/queries";
import { awayMessage } from "../lib/away-message";
import { photoNumbers, groupOpenReports, SEVERE_REASONS } from "../lib/report-groups";
import type { MemberPhotos, ResolveReportDto } from "../types";

/** `key` is the group's key from 10.8 (`frame:…`, `person:…` or `report:…`). */
type Params = { id: string; key: string };

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * 10.9 Decide on a frame or a person: remove the frame, remove the person,
 * or keep it, which shows a hidden frame again. One decision closes every
 * report on it. 10.10 when it's with Everglow: organizers are told no more than that.
 */
export const useReportCheckScreen = () => {
  const { t } = useTranslation("report");
  const { user } = useAuth();
  const params = useLocalSearchParams<Params>();
  const eventId = first(params.id) ?? "";
  const key = first(params.key) ?? "";
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A removal waits for its confirm: the frame (09.10's slip) or the person (11.4's). */
  const [confirming, setConfirming] = useState<"frame" | "person" | null>(null);
  const resolve = useResolveReportMutation();
  const { start, finish } = useOneAtATime();
  const whenInFront = useWhenInFront();
  const tellIfLeft = useTellIfLeft();
  const cantOpenEvent = useCantOpenEvent();

  const eventQuery = useEventQuery(eventId);
  const participantsQuery = useEventParticipantsQuery(eventId);
  const reportsQuery = useEventOpenReportsQuery(eventId);

  const group =
    groupOpenReports(reportsQuery.data ?? [], eventQuery.data?.usage.members ?? 0).find((item) => item.key === key) ??
    null;
  const kind = group?.kind ?? (key.startsWith("person:") ? "person" : "frame");
  const photoId = group?.photoId ?? null;
  const photosQuery = useEventPhotosQuery(eventId, kind === "frame");
  const photos = photosQuery.data ?? [];
  const mayShowPhotos = useMayShowPhotos(eventId, eventQuery.data);
  const photo = (mayShowPhotos && photos.find((item) => item.id === photoId)) || null;
  const number = photoId ? photoNumbers(photos.map((item) => item.id)).get(photoId) : undefined;
  const subject = (participantsQuery.data ?? []).find((person) => person.userId === group?.userId) ?? null;
  // Someone who left the roll, or deleted their account, is no longer in the roll call.
  const name = subject?.name || t("check.left");
  const firstName = name.split(" ")[0];
  const count = group?.reports.length ?? 0;
  const withEverglow = group?.withEverglow ?? false;

  // Not in the list: gone, or joined after it was loaded. Until it is loaded again nobody can say which, so the page
  // can't say what there is to do. With Everglow there is nothing to do either way.
  const isUnknown = !!group?.userId && !subject && !withEverglow;
  useReloadForNewPeople(participantsQuery, [group?.userId]);
  const isAnswered = participantsQuery.isFetchedAfterMount;
  const isLookingUp = isUnknown && !isAnswered && participantsQuery.fetchStatus !== "paused";

  const isLoading =
    isLookingUp ||
    reportsQuery.isLoading ||
    eventQuery.isLoading ||
    participantsQuery.isLoading ||
    (kind === "frame" && photosQuery.isLoading);
  // A list that loaded once stays on screen through a failed refresh.
  const reportsFailure = useLoadFailure(reportsQuery, !!reportsQuery.data);
  const peopleFailure = useLoadFailure({ ...participantsQuery, isPending: !isAnswered }, !isUnknown);
  const loadFailure = reportsFailure ?? peopleFailure;
  const isGone = !isLoading && !loadFailure && !group;

  const title =
    !group || isLoading || loadFailure
      ? t("check.top")
      : withEverglow
        ? kind === "frame"
          ? number
            ? t("everglow.topPhoto", { number })
            : t("everglow.topPhotoNoNumber")
          : t("everglow.topPerson", { name })
        : kind === "frame"
          ? number
            ? t("decide.topPhoto", { number, count })
            : t("decide.topPhotoNoNumber", { count })
          : t("decide.topPerson", { name, count });

  // Not in a list that has loaded, so there is nothing to keep. For a photo the API doesn't say why, so neither do we.
  const isMissing = kind === "frame" ? !photo && !!photosQuery.data : !subject && !!participantsQuery.data;

  const addedAt = photo && eventQuery.data ? formatEventMoment(eventQuery.data, photo.createdAt) : null;

  const onBack = () =>
    router.canGoBack() ? router.back() : router.replace({ pathname: "/events/[id]/reports", params: { id: eventId } });

  /** Quiet when it was already decided, by another organizer or by their own try that lost its answer. */
  const decisionAwayMessage = (failure: unknown) =>
    getErrorCode(failure) === "REPORT_ALREADY_RESOLVED" || cantOpenEvent(eventId, failure)
      ? null
      : awayMessage("decision", failure);

  const decide = async (action: ResolveReportDto["action"], photos?: MemberPhotos) => {
    if (!group?.decidable.length || !start()) return;
    setError(null);
    // Keeping it closes every report on it, so say which was the newest on the screen: the API refuses to close one
    // that came in since (CHANGED_SINCE_SHOWN). The screen then stays, and the mutation loads the reports again.
    const shown = action === "DISMISS" ? { newestTargetReportAt: group.newestAt } : undefined;
    // An organizer can't decide on a report they filed themselves, but another
    // report on the same frame or person closes theirs with it.
    const { decidable } = group;
    const closeAll = async () => {
      let failure: unknown;
      for (const report of decidable) {
        try {
          await resolve.mutateAsync({ eventId, reportId: report.id, action, photos, shown });
          return;
        } catch (caught) {
          failure = caught;
          if (getErrorCode(caught) !== "CANNOT_RESOLVE_OWN_REPORT") break;
        }
      }
      throw failure;
    };
    let failure: unknown;
    try {
      if (await tellIfLeft(closeAll(), decisionAwayMessage)) whenInFront(onBack);
      return;
    } catch (caught) {
      failure = caught;
    }
    finish();
    const code = getErrorCode(failure);
    // Another organizer decided first: the list has caught up, so go back to it.
    if (code === "REPORT_ALREADY_RESOLVED") {
      whenInFront(onBack);
      return;
    }
    // REPORT_ESCALATED: it moved to Everglow meanwhile; the refetch turns this into 10.10.
    if (code === "REPORT_ESCALATED") return;
    setError(isConnectionError(failure) ? t("decide.unconfirmed") : getErrorMessage(failure, t("decide.failed")));
  };

  // Keep closes ordinary reports, but the API hands severe ones to Everglow
  // instead (docs/moderation.md §3), so say so before the organizer taps it.
  const keepGoesToEverglow = (group?.decidable ?? []).some((report) => SEVERE_REASONS.includes(report.reason));

  // Reports move to Everglow one by one, so some can be there while newer ones are still the organizers'.
  // Their decision closes only their own, and the photo or person isn't "fine" yet.
  const othersWithEverglow = count - (group?.decidable.length ?? 0);

  // An organizer can't be removed by another organizer's report decision, nor can you remove yourself.
  const canRemovePerson = !!subject && subject.accessLevel !== "ORGANIZER" && subject.userId !== user?.id;

  return {
    kind,
    title,
    isLoading,
    loadFailure,
    retryingLoad: reportsQuery.isFetching || participantsQuery.isFetching,
    /** Decided elsewhere, or never there: nothing left to do here. */
    isGone,
    withEverglow,
    photo,
    subject,
    subjectPhotoCount: knownPhotoCount(participantsQuery, subject?.userId),
    revealed,
    // With one report the count says nothing the title doesn't.
    /** Every reason on the reports the API lists for organizers. */
    reasons: (group?.reasons ?? []).map((item) =>
      count > 1
        ? t("decide.reasonValue", { reason: t(`reasonLong.${item.reason}`), count: item.count })
        : t(`reasonLong.${item.reason}`),
    ),
    personName: name,
    addedAt,
    notes: (group?.reports ?? []).map((report) => report.note).filter((note): note is string => !!note),
    removePersonLabel: t("decide.removePerson", { name: firstName }),
    /** Only a frame still on the roll can be removed. */
    canRemoveFrame: !!photo,
    canRemovePerson,
    joining: eventQuery.data ? inviteState(eventQuery.data) : undefined,
    /** Their other photos can't be deleted while Everglow reviews the event, nor once it has closed. */
    photosStay: eventQuery.data?.status === "UNDER_REVIEW" || eventQuery.data?.galleryState === "CLOSED",
    error,
    pending: resolve.isPending ? resolve.variables?.action : undefined,
    /** What the last button does: hand it to Everglow, keep what is there, or only close the organizers' reports. */
    keepLabel: keepGoesToEverglow
      ? t("decide.sendToEverglow")
      : isMissing || othersWithEverglow
        ? t("decide.closeReport", { count: group?.decidable.length ?? 0 })
        : kind === "frame"
          ? t("decide.keepPhoto")
          : t("decide.keepPerson"),
    /** What Everglow decides, whatever the organizer picks. */
    everglowNote: keepGoesToEverglow
      ? photo
        ? t("decide.everglowDecidesPhoto")
        : t("decide.everglowDecides")
      : othersWithEverglow
        ? t("decide.someWithEverglow", { count: othersWithEverglow })
        : null,
    confirming,
    onReveal: () => setRevealed(true),
    onRemoveFrame: () => setConfirming("frame"),
    onRemovePerson: () => setConfirming("person"),
    onCancelConfirm: () => setConfirming(null),
    // The slip closes first; the leader on the screen shows the decision going through.
    onConfirmRemoveFrame: () => {
      setConfirming(null);
      void decide("REMOVE_PHOTO");
    },
    onConfirmRemovePerson: (photos: MemberPhotos) => {
      setConfirming(null);
      void decide("REMOVE_MEMBER", photos);
    },
    onKeep: () => void decide("DISMISS"),
    onRetry: () => void Promise.all([reportsQuery.refetch(), participantsQuery.refetch()]),
    onBack,
  };
};
