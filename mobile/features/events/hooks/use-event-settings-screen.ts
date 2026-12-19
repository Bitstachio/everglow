import { useAuth } from "@/context/auth-context";
import { useEventOpenReportsQuery } from "@/features/moderation/api/queries";
import { groupOpenReports } from "@/features/moderation/lib/report-groups";
import { useMyLimitsQuery } from "@/features/profile/api/queries";
import { getErrorMessage } from "@/lib/api/errors";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { formatDate, formatMonth } from "@/lib/format-date";
import { calendarDayIn } from "@/lib/time-zone";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useUpdateEventMutation } from "../api/mutations";
import { useEventParticipantsQuery, useEventQuery } from "../api/queries";
import {
  addMonths,
  calendarDateString,
  calendarMonth,
  galleryWindow,
  monthsBetween,
  onDay,
  parseEventDate,
  startOfDay,
  startOfMonth,
  WEEKDAY_INITIALS,
} from "../lib/new-event";
import { formatEventDay } from "../lib/event-clock";
import { closedOn, inviteCount, inviteState } from "../lib/invite-status";
import { memberRole, storagePair } from "../lib/event-page";
import { useChangeEventCover } from "./use-change-event-cover";
import { useDeleteEvent } from "./use-delete-event";
import { useEventTimeZone } from "./use-event-time-zone";
import { EVENT_TEXT_FIELDS, useEditEventTextForm, type EventTextField } from "./use-edit-event-text-form";

// A roll has at most two invites: participant and viewer.
const ENVELOPE_COUNT_KEYS = [
  "event:settings.inviteCount.0",
  "event:settings.inviteCount.1",
  "event:settings.inviteCount.2",
] as const;

/** Roll settings for upcoming and open galleries. */
export const useEventSettingsScreen = () => {
  const { t } = useTranslation(["event", "create", "common"]);
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;
  const { user } = useAuth();

  const eventQuery = useEventQuery(eventId);
  const participantsQuery = useEventParticipantsQuery(eventId);
  const limitsQuery = useMyLimitsQuery();
  const updateMutation = useUpdateEventMutation(eventId ?? "");

  const event = eventQuery.data ?? null;
  const [deleteVisible, setDeleteVisible] = useState(false);
  const deleteEvent = useDeleteEvent(event, { onDeleted: () => setDeleteVisible(false) });
  const isEventDeleted = deleteEvent.isDeleted;
  const cover = useChangeEventCover(eventId ?? "", Boolean(event?.coverUrl));
  const participants = participantsQuery.data ?? [];
  const role = event ? memberRole(event, participants, user?.id) : "viewer";
  const isOrganizer = role === "organizer";
  const isLoading = eventQuery.isLoading || participantsQuery.isLoading;
  const reportsQuery = useEventOpenReportsQuery(eventId, isOrganizer && event?.status !== "SUSPENDED");

  // The role comes from the member list, so a failed list is a failed load too.
  const loadFailure = useLoadFailure(
    [eventQuery, participantsQuery],
    (event !== null && participantsQuery.data !== undefined) || isEventDeleted(),
  );

  useEffect(() => {
    if (isLoading || !event) return;
    if (!isOrganizer) router.back();
  }, [isLoading, event, isOrganizer, router]);

  // Date and film lock once the gallery is no longer upcoming (EVENT_SCHEDULE_LOCKED).
  const scheduleLocked = event ? event.galleryState !== "UPCOMING" : false;

  const timeZone = useEventTimeZone(event, {
    locked: scheduleLocked,
    onFailed: () => void eventQuery.refetch(),
  });

  const isClosed = event?.galleryState === "CLOSED";
  const subtitle = !event
    ? ""
    : isClosed
      ? t("event:closed.top", { date: formatEventDay(event, closedOn(event)) })
      : event.galleryState === "OPEN"
        ? event.galleryClosesAt
          ? t("event:settings.openUntil", { until: formatEventDay(event, event.galleryClosesAt) })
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
    if (state === "closed") return t("event:settings.invitesClosed");
    if (state === "suspended") return t("event:settings.invitesSuspended");
    const held = inviteCount(event);
    const count = t(ENVELOPE_COUNT_KEYS[Math.min(held, ENVELOPE_COUNT_KEYS.length - 1)]);
    if (held === 0) return count;
    return state === "onHold"
      ? t("event:settings.invitesOnHold", { count })
      : t("event:settings.invitesActive", { count });
  })();

  // The API deletes an event only once it has closed (EVENT_STILL_ACTIVE), with no
  // open reports (EVENT_HAS_OPEN_REPORTS) and not under review (EVENT_UNDER_REVIEW).
  // Delete says the first of those that holds instead of asking the API.
  const openReports = groupOpenReports(reportsQuery.data ?? [], event?.usage.members ?? 0).reduce(
    (count, group) => count + group.reports.length,
    0,
  );
  const openDelete = () => {
    deleteEvent.reset();
    setDeleteVisible(true);
  };
  const deleteRow: { value?: string; disabled?: boolean; onPress?: () => void } = !isClosed
    ? { value: t("event:settings.deleteAfter"), disabled: true }
    : openReports > 0
      ? {
          value: t("event:settings.deleteReports", { count: openReports }),
          onPress: () => {
            if (eventId) router.push({ pathname: "/events/[id]/reports", params: { id: eventId } });
          },
        }
      : event?.status === "UNDER_REVIEW"
        ? { value: t("event:settings.deleteUnderReview"), disabled: true }
        : { onPress: openDelete };

  // The calendar counts in the event's days: today is the day it is there.
  const now = calendarDayIn(new Date(), event?.timezone);
  const latest = parseEventDate(limitsQuery.data?.newEvent.latestDate ?? calendarDateString(now));
  const eventDate = event ? parseEventDate(event.date) : startOfDay(now);
  const filmDays = event?.galleryWindowDays ?? null;

  const [whenVisible, setWhenVisible] = useState(false);
  const [whenDraft, setWhenDraft] = useState(eventDate);
  const [whenMonth, setWhenMonth] = useState(() => startOfMonth(eventDate));
  const [whenError, setWhenError] = useState<string | null>(null);
  const [whenSaving, setWhenSaving] = useState(false);

  const clampWhen = (next: Date) => (startOfDay(next) > startOfDay(latest) ? startOfDay(latest) : startOfDay(next));

  // The latest date comes with the account's limits; until then the calendar would end today.
  const canOpenWhen = !scheduleLocked && Boolean(limitsQuery.data);
  // Everyone else on the roll: the organizer moving it knows already.
  const othersOnEvent = participants.filter((participant) => participant.userId !== user?.id).length;

  const openWhen = () => {
    if (!event || !canOpenWhen) return;
    const date = parseEventDate(event.date);
    setWhenDraft(date);
    setWhenMonth(startOfMonth(date));
    setWhenError(null);
    setWhenVisible(true);
  };

  const draftWindow = galleryWindow(whenDraft, filmDays, now);
  const firstMonth = startOfMonth(now);
  const lastMonth = startOfMonth(latest);
  const monthCount = Math.max(1, monthsBetween(firstMonth, lastMonth) + 1);
  const whenMonths = Array.from({ length: monthCount }, (_, i) => {
    const shown = addMonths(firstMonth, i);
    const days = calendarMonth(shown, {
      selected: whenDraft,
      window: draftWindow,
      today: now,
      latest,
    }).map(({ key, date: day, state }) => ({
      key,
      state,
      label: day ? String(day.getDate()) : null,
      accessibilityLabel: day
        ? state === "unavailable"
          ? t("event:settings.editWhen.unavailable", { day: formatDate(day) })
          : formatDate(day)
        : undefined,
      onPress: day ? () => setWhenDraft((current) => clampWhen(onDay(current, day))) : undefined,
    }));
    return { key: `month-${i}`, title: formatMonth(shown), days };
  });
  const whenMonthIndex = Math.min(Math.max(monthsBetween(firstMonth, whenMonth), 0), monthCount - 1);

  const saveWhen = async () => {
    if (!eventId || whenSaving) return;
    if (calendarDateString(whenDraft) === calendarDateString(eventDate)) {
      setWhenVisible(false);
      return;
    }
    setWhenSaving(true);
    setWhenError(null);
    try {
      // The date alone: the event stays in the time zone it was created in, wherever the organizer is now.
      await updateMutation.mutateAsync({ date: calendarDateString(whenDraft) });
      setWhenVisible(false);
    } catch (error) {
      setWhenError(getErrorMessage(error, t("event:settings.editWhen.failed")));
      // The roll may have opened meanwhile (EVENT_SCHEDULE_LOCKED): show the index as it is now.
      void eventQuery.refetch();
    } finally {
      setWhenSaving(false);
    }
  };

  const [filmVisible, setFilmVisible] = useState(false);
  const [filmDraft, setFilmDraft] = useState<number | null>(filmDays);
  const [filmError, setFilmError] = useState<string | null>(null);
  const [filmSaving, setFilmSaving] = useState(false);

  const openFilm = () => {
    if (!event || scheduleLocked) return;
    setFilmDraft(event.galleryWindowDays);
    setFilmError(null);
    setFilmVisible(true);
  };

  const filmNames = t("create:duration.names", { returnObjects: true }) as Record<string, string | undefined>;
  const filmOptions = (event?.galleryWindowOptions ?? []).map((days) => {
    const name = filmNames[String(days)] ?? t("create:duration.days", { count: days });
    return { days, name, accessibilityLabel: t("create:duration.a11y", { name, count: days }) };
  });
  const filmPreview = galleryWindow(eventDate, filmDraft, now);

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
    } finally {
      setFilmSaving(false);
    }
  };

  // Name and note for guests: each a short text in a sheet over the index.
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
      error: errors.root?.server?.message,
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
    retryingLoad: eventQuery.isFetching || participantsQuery.isFetching,
    onRetryLoad: () => void Promise.all([eventQuery.refetch(), participantsQuery.refetch()]),
    scheduleLocked,
    title: event?.title ?? "",
    subtitle,
    nameValue: event?.title ?? "",
    coverValue: event?.coverUrl ? t("event:settings.coverChange") : t("event:settings.coverAdd"),
    noteValue: note || t("event:settings.noteAdd"),
    whenValue: scheduleLocked ? t("event:settings.locked", { value: whenValue }) : whenValue,
    filmValue: scheduleLocked ? t("event:settings.locked", { value: filmValue }) : filmValue,
    storageValue: t("event:settings.storageUsed", { used: storage.used, limit: storage.limit }),
    invitesValue,
    onBack: () => router.back(),
    onOpenName: () => openTextSheet("title", nameForm),
    onOpenCover: cover.handleChangeCover,
    isUpdatingCover: cover.isUpdatingCover,
    coverCrop: cover.coverCrop,
    onOpenNote: () => openTextSheet("description", noteForm),
    onOpenWhen: canOpenWhen ? openWhen : undefined,
    timeZoneValue: scheduleLocked ? t("event:settings.locked", { value: timeZone.value }) : timeZone.value,
    onOpenTimeZone: scheduleLocked ? undefined : timeZone.open,
    timeZoneSheet: timeZone.sheet,
    onOpenFilm: scheduleLocked ? undefined : openFilm,
    // While the event runs, it can be ended from here, as from its menu.
    onEnd: isClosed
      ? undefined
      : () => {
          if (eventId) router.push({ pathname: "/events/[id]/end-early", params: { id: eventId } });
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
      autoCapitalize: "sentences" as const,
    },
    note: {
      ...textSheetProps("description", noteForm),
      testID: "edit-note-sheet",
      title: t("event:settings.editNote.title"),
      label: t("event:settings.editNote.label"),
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
      edge: t("event:settings.editWhen.edge"),
      months: whenMonths,
      monthIndex: whenMonthIndex,
      onMonthChange: (index: number) => setWhenMonth(addMonths(firstMonth, index)),
      previous: {
        accessibilityLabel: t("event:settings.editWhen.previousMonth"),
        disabled: whenMonth.getTime() <= firstMonth.getTime(),
      },
      next: {
        accessibilityLabel: t("event:settings.editWhen.nextMonth"),
        disabled: whenMonth.getTime() >= lastMonth.getTime(),
      },
      weekdays: WEEKDAY_INITIALS,
      people: othersOnEvent > 0 ? t("event:settings.editWhen.people", { count: othersOnEvent }) : null,
      error: whenError,
      setLabel: t("event:settings.editWhen.move", { day: formatDate(whenDraft) }),
      onSet: () => void saveWhen(),
      isSetting: whenSaving,
    },
    film: {
      visible: filmVisible,
      onClose: () => {
        if (filmSaving) return;
        setFilmVisible(false);
      },
      heading: t("event:settings.editDuration.heading"),
      unit: t("event:settings.editDuration.unit"),
      options: filmOptions,
      selected: filmDraft,
      onSelect: setFilmDraft,
      closes: filmPreview.closesAt ? formatDate(filmPreview.closesAt) : null,
      error: filmError,
      saveLabel: t("common:actions.save"),
      onSave: () => void saveFilm(),
      isSaving: filmSaving,
      canSave: filmDraft != null,
    },
  };
};
