import { getErrorMessage } from "@/lib/api/errors";
import { formatTime } from "@/lib/format-date";
import { timeZonePlace } from "@/lib/time-zone";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useUpdateEventMutation } from "../api/mutations";
import { eventTimeZones } from "../lib/event-time-zones";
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
      time: formatTime(now, timeZone),
      selected: timeZone === selected,
    }));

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
      error,
    },
  };
};
