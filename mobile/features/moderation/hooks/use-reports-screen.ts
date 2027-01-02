import { useEventParticipantsQuery, useEventPhotosQuery, useEventQuery } from "@/features/events/api/queries";
import { useMayShowPhotos } from "@/features/events/api/refusals";
import { useReloadForNewPeople } from "@/features/events/hooks/use-reload-for-new-people";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { usePullRefresh } from "@/hooks/use-pull-refresh";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useEventOpenReportsQuery, useEventRecentReportsQuery } from "../api/queries";
import { doneThisWeek, photoNumbers, groupOpenReports, toCheckCount } from "../lib/report-groups";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** 10.8 To check: one ticket per frame or person, with its reasons and how many. Reporters are never shown. */
export const useReportsScreen = () => {
  const { t } = useTranslation("report");
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = first(id) ?? "";
  const [now] = useState(() => new Date());

  const eventQuery = useEventQuery(eventId);
  const participantsQuery = useEventParticipantsQuery(eventId);
  const photosQuery = useEventPhotosQuery(eventId);
  const reportsQuery = useEventOpenReportsQuery(eventId);
  const recentQuery = useEventRecentReportsQuery(eventId);

  const memberCount = eventQuery.data?.usage.members ?? participantsQuery.data?.length ?? 0;
  const groups = groupOpenReports(reportsQuery.data ?? [], memberCount);
  const toCheck = toCheckCount(groups);
  const numbers = photoNumbers((photosQuery.data ?? []).map((photo) => photo.id));
  const mayShowPhotos = useMayShowPhotos(eventId, eventQuery.data);
  const photos = new Map(mayShowPhotos ? (photosQuery.data ?? []).map((photo) => [photo.id, photo]) : []);
  const people = new Map((participantsQuery.data ?? []).map((person) => [person.userId, person]));

  useReloadForNewPeople(
    participantsQuery,
    groups.map((group) => group.userId),
  );

  const rows = groups.map((group) => {
    const person = group.userId ? people.get(group.userId) : undefined;
    const number = group.photoId ? numbers.get(group.photoId) : undefined;
    // Someone who left the roll, or deleted their account, is no longer in the roll call.
    const byName = person?.name.split(" ")[0] || t("check.leftInline");
    const title =
      group.kind === "person"
        ? person?.name || t("check.left")
        : number
          ? t("check.photoRow", { number, name: byName })
          : t("check.photoRowNoNumber", { name: byName });
    const edge = [
      t("check.edge", { count: group.reports.length, reason: t(`reasonShort.${group.reasons[0].reason}`) }),
      // The heading above those with Everglow says where they are.
      group.hidden && !group.withEverglow ? t("check.hidden") : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      key: group.key,
      withEverglow: group.withEverglow,
      title,
      edge,
      blurred: group.hidden || group.withEverglow,
      photo: group.photoId ? (photos.get(group.photoId) ?? null) : null,
      person: person ?? null,
      onPress: () =>
        router.navigate({ pathname: "/events/[id]/report-check", params: { id: eventId, key: group.key } }),
    };
  });

  const { refreshing, onRefresh } = usePullRefresh(() =>
    Promise.all([reportsQuery.refetch(), recentQuery.refetch(), photosQuery.refetch(), participantsQuery.refetch()]),
  );

  return {
    title: t("check.top"),
    rows: rows.filter((row) => !row.withEverglow),
    /** Reports Everglow decides on: listed last, not counted. */
    withEverglow: rows.filter((row) => row.withEverglow),
    /** What organizers can still decide. */
    toCheck,
    done: doneThisWeek(recentQuery.data ?? [], now),
    // Names and frame numbers come with the roll call and the frames, so wait for them too.
    isLoading: reportsQuery.isLoading || participantsQuery.isLoading || photosQuery.isLoading,
    // A list that loaded once stays on screen through a failed refresh.
    loadFailure: useLoadFailure(reportsQuery, !!reportsQuery.data),
    retryingLoad: reportsQuery.isFetching,
    refreshing,
    onRefresh,
    onBack: () =>
      router.canGoBack() ? router.back() : router.replace({ pathname: "/events/[id]", params: { id: eventId } }),
  };
};
