import { useMyLimitsQuery } from "@/features/profile/api/queries";
import { formatDate, formatMonth } from "@/lib/format-date";
import { useNavigation, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useWatch } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useLoadFailure } from "@/hooks/use-load-failure";
import i18n from "@/i18n/instance";
import { Alert, Keyboard, type TextInput } from "react-native";
import { useSetNewEventCoverMutation } from "../api/mutations";
import {
  addMonths,
  calendarMonth,
  galleryWindow,
  monthsBetween,
  onDay,
  parseEventDate,
  eventDay,
  startOfDay,
  startOfMonth,
  WEEKDAY_INITIALS,
} from "../lib/new-event";
import { useLeaveUnsaved } from "./use-leave-unsaved";
import { useNewEventCover } from "./use-new-event-cover";
import { useNewEventForm } from "./use-new-event-form";
import { useEventLimit } from "./use-event-limit";

export type NewEventStatus = "loading" | "ready" | "notReady" | "full";

/**
 * A new event: its name and description, when it happens, the gallery length
 * and cover; asking before it is thrown away, and listing the open events when
 * the account can't run another. The lengths on offer, their default, the
 * latest date and the event limit all come from the API (`GET /users/me/limits`).
 */
export const useNewEventScreen = () => {
  const { t } = useTranslation("create");
  const router = useRouter();
  const navigation = useNavigation();
  const limitsQuery = useMyLimitsQuery();
  const newEvent = limitsQuery.data?.newEvent;
  const { cover, isPreparing: isPreparingCover, onPickCover, crop: coverCrop } = useNewEventCover();
  const setCoverMutation = useSetNewEventCoverMutation();
  const [hitLimit, setHitLimit] = useState(false);
  const {
    form,
    onSubmit,
    film: chosenFilm,
    mayExist,
  } = useNewEventForm({
    newEvent,
    // The roll is loaded either way; a cover that didn't take can be added from its settings.
    // The answer can come after the form was left, or with another screen opened over it: the
    // event is then on Home, and nothing opens or is said over what they are doing.
    onCreated: async (event) => {
      leave.allowLeave();
      if (cover) {
        try {
          await setCoverMutation.mutateAsync({ eventId: event.id, image: cover });
        } catch {
          if (navigation.isFocused()) Alert.alert(t("cover.didntTakeTitle"), t("cover.didntTake"));
        }
      }
      if (navigation.isFocused()) router.replace(`/events/${event.id}/invite?ready=1`);
    },
    onLimitReached: () => {
      setHitLimit(true);
      void limitsQuery.refetch();
    },
  });
  const [title, date, pickedFilm] = useWatch({
    control: form.control,
    name: ["title", "date", "galleryWindowDays"],
  });
  const galleryWindowDays = chosenFilm(pickedFilm);
  const { errors, isDirty, isSubmitting } = form.formState;
  const full = useEventLimit(limitsQuery.data, hitLimit);
  const loadFailure = useLoadFailure(limitsQuery, !!newEvent || !!full);
  const leave = useLeaveUnsaved((isDirty || cover !== null) && !full);

  // A roll may have closed since the limits were last read.
  const { refetch: refetchLimits } = limitsQuery;
  useEffect(() => {
    void refetchLimits({ cancelRefetch: false });
  }, [refetchLimits]);
  const guestLineRef = useRef<TextInput>(null);

  const now = new Date();
  const latest = parseEventDate(newEvent?.latestDate ?? calendarDateFallback(now));

  // The slip works on a draft; Set writes it to the form.
  const [whenVisible, setWhenVisible] = useState(false);
  const [draft, setDraft] = useState(date);
  const [month, setMonth] = useState(() => startOfMonth(date));
  const clamp = (next: Date) => (startOfDay(next) > startOfDay(latest) ? startOfDay(latest) : startOfDay(next));

  const describeWhen = (when: Date) => {
    const kind = eventDay(when, now);
    return kind === "date" ? formatDate(when) : t(`label.days.${kind}`);
  };

  // Names for the usual lengths; any other length is printed in days.
  const names = t("duration.names", { returnObjects: true }) as Record<string, string | undefined>;
  const filmOptions = (newEvent?.galleryWindowOptions ?? []).map((days) => {
    const name = names[String(days)] ?? t("duration.days", { count: days });
    return { days, name, accessibilityLabel: t("duration.a11y", { name, count: days }) };
  });

  const gallery = galleryWindow(date, galleryWindowDays, now);
  const draftWindow = galleryWindow(draft, galleryWindowDays, now);
  const shownWhen = describeWhen(whenVisible ? draft : date);
  const firstMonth = startOfMonth(now);
  const lastMonth = startOfMonth(latest);

  const daysOf = (shown: Date) =>
    calendarMonth(shown, { selected: draft, window: draftWindow, today: now, latest }).map(
      ({ key, date: day, state }) => ({
        key,
        state,
        label: day ? String(day.getDate()) : null,
        accessibilityLabel: day
          ? state === "unavailable"
            ? t("when.unavailable", { day: formatDate(day) })
            : formatDate(day)
          : undefined,
        onPress: day ? () => setDraft((current) => clamp(onDay(current, day))) : undefined,
      }),
    );
  // Every month a roll can happen in, side by side, so the slip can be swiped through continuously.
  const monthCount = monthsBetween(firstMonth, lastMonth) + 1;
  const months = Array.from({ length: monthCount }, (_, i) => {
    const shown = addMonths(firstMonth, i);
    return { key: `month-${i}`, title: formatMonth(shown), days: daysOf(shown) };
  });
  const monthIndex = Math.min(Math.max(monthsBetween(firstMonth, month), 0), monthCount - 1);

  return {
    // Offline, the first read pauses instead of failing: say so rather than spin.
    status: (loadFailure
      ? "notReady"
      : limitsQuery.isPending
        ? "loading"
        : full
          ? "full"
          : newEvent
            ? "ready"
            : "notReady") as NewEventStatus,
    full,
    /** Why the options aren't here: the failed read, or the generic line when the API sent none. */
    notReady: loadFailure ?? { offline: false, message: i18n.t("error.generic", { ns: "common" }) },
    retrying: limitsQuery.isFetching,
    onRetry: () => void limitsQuery.refetch(),
    form,
    canLoad: title.trim().length > 0 && !isPreparingCover,
    isLoading: isSubmitting,
    error: errors.title?.message ?? errors.description?.message ?? errors.root?.server?.message,
    onLoad: onSubmit,
    whenField: {
      when: shownWhen,
      accessibilityLabel: t("label.editA11y", { when: shownWhen }),
    },
    guestLineRef,
    onNameSubmit: () => guestLineRef.current?.focus(),
    film: {
      options: filmOptions,
      selected: galleryWindowDays,
      onSelect: (days: number) => form.setValue("galleryWindowDays", days, { shouldDirty: true }),
      closes: gallery.closesAt ? formatDate(gallery.closesAt) : null,
    },
    cover: {
      uri: cover?.uri,
      isPreparing: isPreparingCover,
      accessibilityLabel: cover ? t("cover.changeA11y") : t("cover.addA11y"),
      onPress: () => {
        Keyboard.dismiss();
        onPickCover();
      },
    },
    coverCrop,
    when: {
      visible: whenVisible,
      onOpen: () => {
        Keyboard.dismiss();
        setDraft(date);
        setMonth(startOfMonth(date));
        setWhenVisible(true);
      },
      onClose: () => setWhenVisible(false),
      slip: {
        months,
        monthIndex,
        onMonthChange: (index: number) => setMonth(addMonths(firstMonth, index)),
        previous: {
          accessibilityLabel: t("when.previousMonth"),
          disabled: month <= firstMonth,
        },
        next: {
          accessibilityLabel: t("when.nextMonth"),
          disabled: month >= lastMonth,
        },
        weekdays: WEEKDAY_INITIALS,
        setLabel: t("when.set", { day: formatDate(draft) }),
        onSet: () => {
          form.setValue("date", draft, { shouldDirty: true });
          setWhenVisible(false);
        },
      },
    },
    leave: {
      visible: leave.visible,
      // "Nothing has been created" is only true once every try was refused.
      copy: mayExist
        ? {
            edge: t("leave.unanswered.edge"),
            title: t("leave.unanswered.title"),
            body: t("leave.unanswered.body"),
            confirm: t("leave.unanswered.confirm"),
          }
        : { edge: t("leave.edge"), title: t("leave.title"), body: t("leave.body"), confirm: t("leave.throwAway") },
      onKeepEditing: leave.onKeepEditing,
      onThrowAway: leave.onThrowAway,
    },
    onBackToEvents: () => router.back(),
    onOpenEvent: (event: { id: string }) => router.navigate(`/events/${event.id}`),
    onClose: () => router.back(),
  };
};

const calendarDateFallback = (now: Date) => {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};
