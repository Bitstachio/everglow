import { useMyLimitsQuery } from "@/features/profile/api/queries";
import { useFocusEffect, useNavigation, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { useWatch } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { useTellIfLeft } from "@/hooks/use-tell-if-left";
import i18n from "@/i18n/instance";
import { isConnectionError } from "@/lib/api/errors";
import { Alert, Keyboard, type TextInput } from "react-native";
import { useSetNewEventCoverMutation } from "../api/mutations";
import { useCantOpenEvent } from "../api/queries";
import { calendarDateString, galleryWindow, isSameDay, parseEventDate } from "../lib/new-event";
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
  const { cover, isPreparing: isPreparingCover, onPickCover, menu: coverMenu, crop: coverCrop } = useNewEventCover();
  const setCoverMutation = useSetNewEventCoverMutation();
  const cantOpenEvent = useCantOpenEvent();
  const tellIfLeft = useTellIfLeft(navigation.isFocused);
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
    // event is then on Home, and nothing opens over what they are doing. Only a failed cover is said.
    onCreated: async (event) => {
      leave.allowLeave();
      if (cover) {
        const failure = (error: unknown) =>
          isConnectionError(error)
            ? {
                title: t("cover.unconfirmedTitle"),
                away: t("cover.unconfirmedAway", { title: event.title }),
                body: t("cover.unconfirmed"),
              }
            : {
                title: t("cover.didntTakeTitle"),
                away: t("cover.didntTakeAway", { title: event.title }),
                body: t("cover.didntTake"),
              };
        try {
          await tellIfLeft(setCoverMutation.mutateAsync({ eventId: event.id, image: cover }), (error) =>
            cantOpenEvent(event.id, error) ? null : { title: failure(error).away, body: failure(error).body },
          );
        } catch (error) {
          Alert.alert(failure(error).title, failure(error).body);
        }
      }
      if (navigation.isFocused()) router.replace(`/events/${event.id}/invite?ready=1`);
    },
    onLimitReached: () => {
      setHitLimit(true);
      void limitsQuery.refetch();
    },
  });
  const [date, pickedFilm] = useWatch({ control: form.control, name: ["date", "galleryWindowDays"] });
  // Only whether there is a name: the screen doesn't render again for each letter.
  const hasName = useWatch({ control: form.control, name: "title", compute: (title) => title.trim().length > 0 });
  const galleryWindowDays = chosenFilm(pickedFilm);
  const { errors, isDirty, isSubmitting } = form.formState;
  const full = useEventLimit(limitsQuery.data, { hitLimit, isReading: limitsQuery.isFetching });
  const loadFailure = useLoadFailure(limitsQuery, !!newEvent || !!full);
  const leave = useLeaveUnsaved((isDirty || cover !== null) && !full);

  // A roll may have closed since the limits were last read, or been ended from the list shown here.
  const { refetch: refetchLimits } = limitsQuery;
  useFocusEffect(
    useCallback(() => {
      setHitLimit(false);
      void refetchLimits({ cancelRefetch: false });
    }, [refetchLimits]),
  );
  const guestLineRef = useRef<TextInput>(null);

  const now = new Date();
  const latest = parseEventDate(newEvent?.latestDate ?? calendarDateString(now));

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
    canLoad: hasName && !isPreparingCover,
    isLoading: isSubmitting,
    error: errors.title?.message ?? errors.description?.message ?? errors.root?.server?.message,
    onLoad: onSubmit,
    guestLineRef,
    onNameSubmit: () => guestLineRef.current?.focus(),
    film: {
      options: newEvent?.galleryWindowOptions ?? [],
      selected: galleryWindowDays,
      onSelect: (days: number) => form.setValue("galleryWindowDays", days, { shouldDirty: true }),
      closesAfter: (days: number) => galleryWindow(date, days, now).closesAt,
      // An event for today opens as it is created, and its schedule locks (docs/event-quotas.md).
      opensNow: isSameDay(date, now),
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
    coverMenu,
    coverCrop,
    when: {
      date,
      latest,
      onChange: (next: Date) => form.setValue("date", next, { shouldDirty: true }),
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
