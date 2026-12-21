import { formatDate } from "@/lib/format-date";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard } from "react-native";
import { eventDay, galleryWindow } from "../lib/new-event";
import { DatePickerSheet } from "./date-picker-sheet";
import { WhenField } from "./when-field";

type WhenPickerProps = {
  date: Date;
  /** The last day the API allows. */
  latest: Date;
  /** How long the gallery stays open, shaded in the calendar. */
  galleryWindowDays: number | null;
  disabled?: boolean;
  onChange: (date: Date) => void;
};

/**
 * When a new event happens: the day, and the calendar that changes it. The
 * field follows each tap while the calendar is open, without the rest of the
 * form rendering again.
 */
export const WhenPicker = ({ date, latest, galleryWindowDays, disabled, onChange }: WhenPickerProps) => {
  const { t } = useTranslation("create");
  const [visible, setVisible] = useState(false);
  const [picked, setPicked] = useState(date);

  const shown = visible ? picked : date;
  const kind = eventDay(shown);
  const when = kind === "date" ? formatDate(shown) : t(`label.days.${kind}`);

  return (
    <>
      <WhenField
        testID="new-event-when"
        heading={t("when.heading")}
        when={when}
        accessibilityLabel={t("label.editA11y", { when })}
        disabled={disabled}
        onPress={() => {
          Keyboard.dismiss();
          setPicked(date);
          setVisible(true);
        }}
      />
      <DatePickerSheet
        visible={visible}
        onClose={() => setVisible(false)}
        edge={t("when.edge")}
        day={date}
        latest={latest}
        windowFor={(day) => galleryWindow(day, galleryWindowDays)}
        onPick={setPicked}
        setLabel={(day) => t("when.set", { day })}
        onSet={(day) => {
          onChange(day);
          setVisible(false);
        }}
      />
    </>
  );
};
