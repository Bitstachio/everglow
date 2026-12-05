import { formatDate, formatMonth } from "@/lib/format-date";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { isGalleryUploadDay, type GalleryUploadDays } from "../lib/gallery-filters";
import { addMonths, calendarMonth, monthsBetween, startOfMonth, WEEKDAY_INITIALS } from "../lib/new-event";
import { formatFilterDay, parseFilterDay } from "../utils";
import { DatePickerCard } from "./date-picker-card";

type GalleryDayPickerProps = {
  /** The days photos can have been added on; every other day can't be picked. */
  days: GalleryUploadDays;
  /** The day already in the filter (YYYY-MM-DD), if any. */
  selected: string | null;
  onSet: (day: string) => void;
};

/**
 * One upload day on the app's own calendar. Opens on the day already picked,
 * or on the last day photos could be added.
 */
export const GalleryDayPicker = ({ days, selected, onSet }: GalleryDayPickerProps) => {
  const { t } = useTranslation("event");
  const [draft, setDraft] = useState(() =>
    selected && isGalleryUploadDay(parseFilterDay(selected), days) ? parseFilterDay(selected) : days.last,
  );
  const [month, setMonth] = useState(() => startOfMonth(draft));

  const firstMonth = startOfMonth(days.first);
  const monthCount = monthsBetween(firstMonth, startOfMonth(days.last)) + 1;
  const months = Array.from({ length: monthCount }, (_, i) => {
    const shown = addMonths(firstMonth, i);
    const cells = calendarMonth(shown, {
      selected: draft,
      window: { opensAt: draft, closesAt: null },
      today: days.first,
      latest: days.last,
    }).map(({ key, date: day, state }) => ({
      key,
      state,
      label: day ? String(day.getDate()) : null,
      accessibilityLabel: day
        ? state === "unavailable"
          ? t("gallery.filter.dayUnavailable", { day: formatDate(day) })
          : formatDate(day)
        : undefined,
      onPress: day ? () => setDraft(day) : undefined,
    }));
    return { key: `month-${i}`, title: formatMonth(shown), days: cells };
  });
  const monthIndex = Math.min(Math.max(monthsBetween(firstMonth, month), 0), monthCount - 1);

  return (
    <DatePickerCard
      edge={t("gallery.filter.dayEdge")}
      months={months}
      monthIndex={monthIndex}
      onMonthChange={(index) => setMonth(addMonths(firstMonth, index))}
      previous={{ accessibilityLabel: t("gallery.filter.previousMonth"), disabled: monthIndex === 0 }}
      next={{ accessibilityLabel: t("gallery.filter.nextMonth"), disabled: monthIndex === monthCount - 1 }}
      weekdays={WEEKDAY_INITIALS}
      setLabel={t("gallery.filter.showDay", { day: formatDate(draft) })}
      onSet={() => onSet(formatFilterDay(draft))}
    />
  );
};
