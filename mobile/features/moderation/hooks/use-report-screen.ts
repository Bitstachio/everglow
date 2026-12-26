import { useEventParticipantsQuery, useEventQuery } from "@/features/events/api/queries";
import { firstName as firstNameOf } from "@/features/events/lib/event-page";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useWhenInFront } from "@/hooks/use-when-in-front";
import { getErrorMessage, isApiError } from "@/lib/api/errors";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler } from "react-native";
import { useReportMutation } from "../api/mutations";
import { useReportedPhotoQuery } from "../api/queries";
import {
  goesOnlyToEverglow,
  lastOrganizerReason,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  REPORT_TARGET_COPY_KEY,
  type ReportTarget,
} from "../lib/reasons";
import type { ReportReason } from "../types";

type Params = { id: string; photoId?: string; userId?: string; number?: string; from?: string };

/** What the roll shows once a report is sent (10.4): `reported=frame` and so on. */
export type ReportedParam = ReportTarget;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * 10.1–10.6 One ticket for a frame (`photoId`), a person (`userId`) or the
 * roll (neither). One reason, ticked; Something else adds a short note. The
 * two serious reasons go only to Everglow, and the ticket says so.
 */
export const useReportScreen = () => {
  const { t } = useTranslation(["report", "event"]);
  const params = useLocalSearchParams<Params>();
  const eventId = first(params.id) ?? "";
  const photoId = first(params.photoId);
  const userId = first(params.userId);
  // Chosen for a photo in the grid, not for the open one.
  const fromGrid = first(params.from) === "grid";
  const photoNumber = Number(first(params.number));
  const target: ReportTarget = photoId ? "frame" : userId ? "person" : "roll";

  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const report = useReportMutation();
  const { start, finish } = useOneAtATime();
  const whenInFront = useWhenInFront();

  const eventQuery = useEventQuery(eventId, !report.isSuccess);
  const participantsQuery = useEventParticipantsQuery(eventId, target !== "roll" && !report.isSuccess);
  const photoQuery = useReportedPhotoQuery(photoId, !report.isSuccess);

  const event = eventQuery.data ?? null;
  const participants = participantsQuery.data ?? [];
  const photo = photoQuery.data ?? null;
  const subjectId = target === "frame" ? photo?.addedById : userId;
  const subject = participants.find((participant) => participant.userId === subjectId) ?? null;
  // Organizers go on seeing a frame they report in their own roll: they're the ones who judge it.
  const isOrganizer = event?.accessLevel === "ORGANIZER";
  // Until the roll call loads, or for someone who has left it.
  const name = subject?.name || t("event:people.unknown");
  const firstName = firstNameOf(name) || name;
  const number = Number.isInteger(photoNumber) && photoNumber > 0 ? photoNumber : null;
  const serious = reason !== null && goesOnlyToEverglow(reason);
  // The API sends these to Everglow at once: the organizers can't judge them.
  const goesToEverglow = subject?.accessLevel === "ORGANIZER" || event?.galleryState === "CLOSED";
  // Until the event and the person are known, the ticket can't say who gets the report.
  const destinationKnown =
    target === "roll" || Boolean(event && participantsQuery.data && (target === "person" || photo));

  const title =
    target === "frame"
      ? number
        ? t("top.photo", { number })
        : t("top.photoNoNumber")
      : target === "person"
        ? t("top.person", { name })
        : event?.title
          ? t("top.event", { title: event.title })
          : t("menu.reportEvent");

  const frameLabel = number
    ? subject
      ? t("subject.photo", { number, name: firstName })
      : t("subject.photoNoName", { number })
    : name;
  const subjectLabel = `▸ ${
    target === "frame"
      ? frameLabel
      : target === "person"
        ? subject?.username
          ? t("subject.person", { name: firstName, username: subject.username })
          : firstName
        : t("subject.event")
  }`;

  // Reported from the viewer, going back reopens that photo. From the grid, it goes back there.
  const reopensPhoto = Boolean(photoId) && !fromGrid;
  const backToPhoto = useCallback(
    () => router.dismissTo({ pathname: "/events/[id]", params: { id: eventId, resume: photoId } }),
    [eventId, photoId],
  );
  const onBack = () =>
    reopensPhoto
      ? backToPhoto()
      : router.canGoBack()
        ? router.back()
        : router.replace({ pathname: "/events/[id]", params: { id: eventId } });

  // Android's back does the same as the X; on its own it would land on the event.
  useFocusEffect(
    useCallback(() => {
      if (!reopensPhoto) return;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        backToPhoto();
        return true;
      });
      return () => subscription.remove();
    }, [reopensPhoto, backToPhoto]),
  );

  const onSend = () => {
    if (!reason || !start()) return;
    setError(null);
    report.mutate(
      {
        eventId,
        target,
        photoId,
        userId,
        reason,
        note: reason === "OTHER" ? note.trim().slice(0, REPORT_NOTE_MAX) || undefined : undefined,
      },
      {
        onSuccess: () => {
          const reported: ReportedParam = target;
          whenInFront(() => router.dismissTo({ pathname: "/events/[id]", params: { id: eventId, reported } }));
        },
        onError: (failure) => {
          finish();
          // A frame hidden or removed since the menu opened, or a roll that's gone.
          // Someone who has left the roll is a 403 with its own message.
          if (isApiError(failure) && failure.status === 404) {
            setError(t(target === "frame" ? "gone.photo" : "gone.event"));
            return;
          }
          setError(getErrorMessage(failure, t("failed")));
        },
      },
    );
  };

  return {
    target,
    title,
    eventId,
    event,
    photo,
    subject,
    name,
    firstName,
    subjectLabel,
    reasons: REPORT_REASONS[target].map((value) => ({
      reason: value,
      label: t(`reasons.${REPORT_TARGET_COPY_KEY[target]}.${value}` as "reasons.photo.SPAM"),
      checked: value === reason,
    })),
    dividerAfter: lastOrganizerReason(target),
    // A serious reason's "Goes straight to Everglow" divider already says where it goes.
    footer:
      serious || !destinationKnown
        ? undefined
        : target === "roll"
          ? t("ticket.footer.event")
          : [
              goesToEverglow ? t("ticket.footer.everglow", { name: firstName }) : t("ticket.footer.organizers"),
              ...(target === "frame" && !isOrganizer ? [t("ticket.footer.photoHidden")] : []),
            ].join(" "),
    reason,
    serious,
    note,
    noteMax: REPORT_NOTE_MAX,
    error,
    isSending: report.isPending,
    canSend: reason !== null && !report.isPending,
    onPick: (value: ReportReason) => {
      setError(null);
      setReason(value);
    },
    onChangeNote: setNote,
    onSend,
    onBack,
  };
};
