import { getErrorMessage } from "@/lib/api/errors";
import { formatTime } from "@/lib/format-date";
import { isKnownTimeZone, timeZonePlace } from "@/lib/time-zone";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useUpdateEventMutation } from "../api/mutations";
import { dayHasBegun, eventTimeZones } from "../lib/event-time-zones";
import { deviceTimeZone } from "../lib/new-event";
import type { EventResponseDto } from "../types";

type Options = {
  /** Once the event has opened its days are fixed (EVENT_SCHEDULE_LOCKED). */
  locked: boolean;
  /** A save was refused: the event may have opened meanwhile. */
  onFailed: () => void;
};

/** The time zone row in event settings and the sheet that changes it. */
export const useEventTimeZone = (event: EventResponseDto | null, { locked, onFailed }: Options) => {
  const { t } = useTranslation(["event", "common"]);
  const { mutateAsync, isPending } = useUpdateEventMutation(event?.id ?? "");
  const [visible, setVisible] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const now = new Date();
  const selected = draft ?? event?.timezone ?? null;
  const zones = event && visible ? eventTimeZones(event.timezone, deviceTimeZone()) : null;
  const choices = (timeZones: string[] = []) =>
    timeZones.map((timeZone) => ({
      timeZone,
      place: timeZonePlace(timeZone),
      // A zone the phone doesn't know has no time to show: it would be the phone's own.
      time: isKnownTimeZone(timeZone) ? formatTime(now, timeZone) : null,
      selected: timeZone === selected,
    }));

  // The event's day has already begun there: saving opens the gallery at once and locks the schedule.
  const opensNow =
    event !== null &&
    selected !== null &&
    selected !== event.timezone &&
    isKnownTimeZone(selected) &&
    dayHasBegun(event.date, selected, now);

  const save = async () => {
    if (!event || !selected || isPending) return;
    if (selected === event.timezone) {
      setVisible(false);
      return;
    }
    setError(null);
    try {
      await mutateAsync({ timezone: selected });
      setVisible(false);
    } catch (failure) {
      setError(getErrorMessage(failure, t("event:settings.editTimeZone.failed")));
      onFailed();
    }
  };

  return {
    value: event ? timeZonePlace(event.timezone) : "",
    open: () => {
      if (!event || locked) return;
      setDraft(null);
      setError(null);
      setVisible(true);
    },
    sheet: {
      visible,
      onClose: () => {
        if (!isPending) setVisible(false);
      },
      groups: [
        // The event's place and the phone's need no heading.
        { heading: null, choices: choices(zones?.first) },
        { heading: t("event:settings.editTimeZone.northAmerica"), choices: choices(zones?.northAmerica) },
        { heading: t("event:settings.editTimeZone.elsewhere"), choices: choices(zones?.elsewhere) },
      ],
      onSelect: setDraft,
      onSave: () => void save(),
      isSaving: isPending,
      notice: opensNow ? t("event:settings.editTimeZone.opensNow", { place: timeZonePlace(selected) }) : null,
      error,
    },
  };
};
