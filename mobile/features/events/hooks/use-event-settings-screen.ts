import { useAuth } from "@/context/auth-context";
import { useOrganizerReports } from "@/features/moderation/hooks/use-organizer-reports";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useMyLimitsQuery } from "@/features/profile/api/queries";
import { getErrorMessage } from "@/lib/api/errors";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { formatDate } from "@/lib/format-date";
import { calendarDayIn } from "@/lib/time-zone";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useWindowDimensions } from "react-native";
import { useUpdateEventMutation } from "../api/mutations";
import { useEventParticipantsQuery, useEventQuery } from "../api/queries";
import { deleteWaitsFor, isDeletable } from "../lib/delete-event";
import { calendarDateString, galleryWindow, isSameDay, parseEventDate, startOfDay } from "../lib/new-event";
import { formatEventDay } from "../lib/event-clock";
import { closedOn, endedWithoutPhotos, hasEnded, inviteCount, inviteState } from "../lib/invite-status";
import { eventStatus, memberRole, storagePair } from "../lib/event-page";
import { useChangeEventCover } from "./use-change-event-cover";
import { useDeleteEvent } from "./use-delete-event";
import { EVENT_TEXT_FIELDS, useEditEventTextForm, type EventTextField } from "./use-edit-event-text-form";

// A roll has at most two invites: participant and viewer.
const ENVELOPE_COUNT_KEYS = [
  "event:settings.inviteCount.0",
  "event:settings.inviteCount.1",
  "event:settings.inviteCount.2",
] as const;

/** Roll settings for upcoming and open galleries. */
export const useEventSettingsScreen = () => {
  const { height: windowHeight } = useWindowDimensions();
  const { t } = useTranslation(["event", "create", "common"]);
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;
  const { user } = useAuth();

  const eventQuery = useEventQuery(eventId);
  const limitsQuery = useMyLimitsQuery();
  const updateMutation = useUpdateEventMutation(eventId ?? "");

  const event = eventQuery.data ?? null;
  const [deleteVisible, setDeleteVisible] = useState(false);
  const deleteEvent = useDeleteEvent(event, { onDeleted: () => setDeleteVisible(false) });
  const isEventDeleted = deleteEvent.isDeleted;
  const cover = useChangeEventCover(eventId ?? "", event?.title ?? "", Boolean(event?.coverUrl));
  const role = event ? memberRole(event) : "viewer";
  const isOrganizer = role === "organizer";
  const isLoading = eventQuery.isLoading;
  const reports = useOrganizerReports(event);

  const loadFailure = useLoadFailure(eventQuery, event !== null || isEventDeleted());

  useEffect(() => {
    if (isLoading || !event) return;
    if (!isOrganizer) router.back();
  }, [isLoading, event, isOrganizer, router]);

  // Date and film lock once the gallery is no longer upcoming (EVENT_SCHEDULE_LOCKED).
  const scheduleLocked = event ? event.galleryState !== "UPCOMING" : false;

  const isClosed = event?.galleryState === "CLOSED";
  const ended = event !== null && hasEnded(event);
  const status = event ? eventStatus(event) : null;
  const subtitle = !event
    ? ""
    : isClosed
      ? t("event:closed.top", { date: formatEventDay(event, closedOn(event)) })
      : status === "suspended"
        ? t("event:band.suspended")
        : status === "underReview"
          ? t("event:band.onHold")
          : event.galleryState === "OPEN"
            ? endedWithoutPhotos(event)
              ? t("event:settings.ended")
              : event.galleryClosesAt
                ? t(ended ? "event:settings.endedUntil" : "event:settings.openUntil", {
                    until: formatEventDay(event, event.galleryClosesAt),
                  })
                : t("event:settings.open")
            : t("event:settings.opens", { when: formatEventDay(event, event.date) });

  const whenValue = event ? formatDate(event.date) : "";
  const filmValue =
    event?.galleryWindowDays != null ? t("event:settings.durationDays", { count: event.galleryWindowDays }) : "";

  const storage =
    event != null
      ? storagePair(Number(event.usage.storageBytes), Number(event.limits.storageBytes))
      : { used: "0", limit: "" };

  const note = event?.description?.trim() ?? "";

  // The invites as the API lists them: how many, and whether they work right
  // now. Status only: inviting happens from the footer and People. A closed
  // roll lists none, since nobody can join it.
  const invitesValue = (() => {
    if (!event) return "";
    const state = inviteState(event);
    if (state === "closed" || state === "ended") return t("event:settings.invitesClosed");
    if (state === "suspended") return t("event:settings.invitesSuspended");
    const held = inviteCount(event);
    const count = t(ENVELOPE_COUNT_KEYS[Math.min(held, ENVELOPE_COUNT_KEYS.length - 1)]);
    if (held === 0) return count;
    return state === "onHold"
      ? t("event:settings.invitesOnHold", { count })
      : t("event:settings.invitesActive", { count });
  })();

  // The API deletes an event only once it has closed, or was ended and has no photos left
  // (EVENT_STILL_ACTIVE). Delete says what it still waits for instead of asking the API.
  // One that ended with photos has a date for it: the day after its photos' last. A
  // suspended one is Everglow's to decide on.
  const canDelete = event !== null && isDeletable(event);
  const deletableFrom =
    !canDelete && ended && event.galleryClosesAt && status !== "suspended"
      ? formatEventDay(event, new Date(new Date(event.galleryClosesAt).getTime() + 1))
      : null;
  const deleteWaits = event ? deleteWaitsFor(event, reports.groups) : null;
  const openDelete = () => {
    deleteEvent.reset();
    setDeleteVisible(true);
  };
  // `ready`: a tap asks to delete, instead of the row saying what it waits for.
  const deleteRow: {
    ready?: boolean;
    value?: string;
    needsYou?: boolean;
    disabled?: boolean;
    onPress?: () => void;
  } =
    !canDelete && !deletableFrom
      ? { value: t("event:settings.deleteAfter"), disabled: true }
      : deleteWaits
        ? {
            value: deleteWaits.reason,
            needsYou: deleteWaits.needsYou,
            disabled: !deleteWaits.opensReports,
            onPress: deleteWaits.opensReports
              ? () => {
                  if (eventId) router.navigate({ pathname: "/events/[id]/reports", params: { id: eventId } });
                }
              : undefined,
          }
        : deletableFrom
          ? { value: t("event:settings.deleteFrom", { day: deletableFrom }), disabled: true }
          : { ready: true, onPress: openDelete };

  // The calendar counts in the event's days: today is the day it is there.
  const now = calendarDayIn(new Date(), event?.timezone);
  const latest = parseEventDate(limitsQuery.data?.newEvent.latestDate ?? calendarDateString(now));
  const eventDate = event ? parseEventDate(event.date) : startOfDay(now);
  const filmDays = event?.galleryWindowDays ?? null;

  const [whenVisible, setWhenVisible] = useState(false);
  const [whenError, setWhenError] = useState<string | null>(null);
  const [whenSaving, setWhenSaving] = useState(false);
  const dateSave = useOneAtATime();

  // The latest date comes with the account's limits; until then the calendar would end today.
  const canOpenWhen = !scheduleLocked && Boolean(limitsQuery.data);
  // Everyone else on the roll: the organizer moving it knows already. The event's
  // count also has members who will never see it (an account being deleted), so
  // the people list counts once it is there; it loads only for the move.
  const people = useEventParticipantsQuery(eventId, whenVisible).data;
  const othersOnEvent = people
    ? people.filter((person) => person.userId !== user?.id).length
    : event
      ? event.usage.members - 1
      : 0;

  const openWhen = () => {
    if (!event || !canOpenWhen) return;
    setWhenError(null);
    setWhenVisible(true);
  };

  const saveWhen = async (day: Date) => {
    if (!eventId) return;
    if (calendarDateString(day) === calendarDateString(eventDate)) {
      setWhenVisible(false);
      return;
    }
    setWhenSaving(true);
    setWhenError(null);
    try {
      // The date alone: the event stays in the time zone it was created in, wherever the organizer is now.
      await updateMutation.mutateAsync({ date: calendarDateString(day) });
      setWhenVisible(false);
    } catch (error) {
      setWhenError(getErrorMessage(error, t("event:settings.editWhen.failed")));
      // The roll may have opened meanwhile (EVENT_SCHEDULE_LOCKED): show the index as it is now.
      void eventQuery.refetch();
    }
    setWhenSaving(false);
  };

  const [filmVisible, setFilmVisible] = useState(false);
  const [filmDraft, setFilmDraft] = useState<number | null>(filmDays);
  const [filmError, setFilmError] = useState<string | null>(null);
  const [filmSaving, setFilmSaving] = useState(false);
  const durationSave = useOneAtATime();

  const openFilm = () => {
    if (!event || scheduleLocked) return;
    setFilmDraft(event.galleryWindowDays);
    setFilmError(null);
    setFilmVisible(true);
  };

  const saveFilm = async () => {
    if (!eventId || filmSaving || filmDraft == null) return;
    if (filmDraft === filmDays) {
      setFilmVisible(false);
      return;
    }
    setFilmSaving(true);
    setFilmError(null);
    try {
      await updateMutation.mutateAsync({ galleryWindowDays: filmDraft });
      setFilmVisible(false);
    } catch (error) {
      setFilmError(getErrorMessage(error, t("event:settings.editDuration.failed")));
      // The roll may have opened meanwhile (EVENT_SCHEDULE_LOCKED): show the index as it is now.
      void eventQuery.refetch();
    }
    setFilmSaving(false);
  };

  // Name and description: each a short text in a sheet over the index.
  const [textSheet, setTextSheet] = useState<EventTextField | null>(null);
  const closeTextSheet = () => setTextSheet(null);
  const nameForm = useEditEventTextForm({
    eventId: eventId ?? "",
    field: "title",
    initialText: event?.title ?? "",
    onSuccess: closeTextSheet,
  });
  const noteForm = useEditEventTextForm({
    eventId: eventId ?? "",
    field: "description",
    initialText: event?.description ?? "",
    onSuccess: closeTextSheet,
  });

  const textSheetProps = (field: EventTextField, { form, onSubmit }: typeof nameForm) => {
    const { isSubmitting, isDirty, errors } = form.formState;
    return {
      visible: textSheet === field,
      onClose: () => {
        if (isSubmitting) return;
        closeTextSheet();
      },
      maxLength: EVENT_TEXT_FIELDS[field].maxLength,
      control: form.control,
      isDirty,
      isSubmitting,
      saveError: errors.root?.server?.message,
      onSave: onSubmit,
    };
  };

  const openTextSheet = (field: EventTextField, { form }: typeof nameForm) => {
    if (!event) return;
    form.reset({ text: (field === "title" ? event.title : event.description) ?? "" });
    setTextSheet(field);
    // Start from what's saved now: another organizer may have changed it since the event was loaded.
    void eventQuery.refetch();
  };

  return {
    event,
    isLoading: isLoading || !event || !isOrganizer,
    loadFailure,
    retryingLoad: eventQuery.isFetching,
    onRetryLoad: () => void eventQuery.refetch(),
    scheduleLocked,
    title: event?.title ?? "",
    subtitle,
    nameValue: event?.title ?? "",
    coverValue: cover.busy
      ? t(cover.busy === "uploading" ? "event:settings.coverUploading" : "event:settings.coverRemoving")
      : event?.coverUrl
        ? t("event:settings.coverChange")
        : t("event:settings.coverAdd"),
    noteValue: note || t("event:settings.noteAdd"),
    hasNote: Boolean(note),
    whenValue: scheduleLocked ? t("event:settings.locked", { value: whenValue }) : whenValue,
    filmValue: scheduleLocked ? t("event:settings.locked", { value: filmValue }) : filmValue,
    storageValue: t("event:settings.storageUsed", { used: storage.used, limit: storage.limit }),
    invitesValue,
    onBack: () => router.back(),
    onOpenName: () => openTextSheet("title", nameForm),
    /** Nothing to press while the cover uploads or is removed; the row says which. */
    onOpenCover: cover.busy ? undefined : cover.handleChangeCover,
    coverMenu: cover.coverMenu,
    coverCrop: cover.coverCrop,
    onOpenNote: () => openTextSheet("description", noteForm),
    onOpenWhen: canOpenWhen ? openWhen : undefined,
    onOpenFilm: scheduleLocked ? undefined : openFilm,
    /** Why the date and the duration don't change; an event that was ended has no more use for the reason. */
    saysScheduleLocked: event?.galleryState === "OPEN" && !ended,
    // While the event runs, it can be ended from here, as from its menu.
    onEnd:
      isClosed || ended
        ? undefined
        : () => {
            if (eventId) router.navigate({ pathname: "/events/[id]/end-early", params: { id: eventId } });
          },
    deleteRow,
    deleteEvent: {
      ...deleteEvent.slip,
      visible: deleteVisible,
      // Home once the slip has gone.
      onClosed: deleteEvent.leaveIfDeleted,
      onClose: () => {
        if (deleteEvent.isDeleting) return;
        setDeleteVisible(false);
      },
    },
    name: {
      ...textSheetProps("title", nameForm),
      testID: "edit-name-sheet",
      title: t("event:settings.editName.title"),
      placeholder: t("event:settings.editName.placeholder"),
      accessibilityLabel: t("event:settings.editName.a11y"),
      saveLabel: t("common:actions.save"),
      maxLines: 2,
      autoCapitalize: "sentences" as const,
    },
    note: {
      ...textSheetProps("description", noteForm),
      testID: "edit-note-sheet",
      title: t("event:settings.editNote.title"),
      // On a short phone a fifth line would push the count under the footer.
      maxLines: windowHeight < 700 ? 4 : 5,
      lineBreaks: true,
      hint: t("event:settings.editNote.hint"),
      placeholder: t("event:settings.editNote.placeholder"),
      accessibilityLabel: t("event:settings.editNote.a11y"),
      saveLabel: t("common:actions.save"),
    },
    when: {
      visible: whenVisible,
      onClose: () => {
        if (whenSaving) return;
        setWhenVisible(false);
      },
      edge: t("create:when.edge"),
      day: eventDate,
      earliest: now,
      latest,
      closesAt: (day: Date) => galleryWindow(day, filmDays, now).closesAt,
      // An event moved to its today opens as it is saved, and its schedule locks (docs/event-quotas.md).
      opensNow: (day: Date) => isSameDay(day, now),
      people: othersOnEvent > 0 ? t("event:settings.editWhen.people", { count: othersOnEvent }) : null,
      error: whenError,
      setLabel: (day: string) => t("event:settings.editWhen.move", { day }),
      onSet: (day: Date) => {
        if (dateSave.start()) void saveWhen(day).finally(dateSave.finish);
      },
      isSetting: whenSaving,
    },
    film: {
      visible: filmVisible,
      onClose: () => {
        if (filmSaving) return;
        setFilmVisible(false);
      },
      heading: t("event:settings.editDuration.heading"),
      options: event?.galleryWindowOptions ?? [],
      selected: filmDraft,
      onSelect: setFilmDraft,
      closesAfter: (days: number) => galleryWindow(eventDate, days, now).closesAt,
      error: filmError,
      saveLabel: t("common:actions.save"),
      onSave: () => {
        if (durationSave.start()) void saveFilm().finally(durationSave.finish);
      },
      isSaving: filmSaving,
      canSave: filmDraft != null,
    },
  };
};
