import { formatDate } from "@/lib/format-date";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard } from "react-native";
import { eventDay } from "../lib/new-event";
import { DatePickerSheet } from "./date-picker-sheet";
import { WhenField } from "./when-field";

type WhenPickerProps = {
  date: Date;
  /** The last day the API allows. */
  latest: Date;
  disabled?: boolean;
  onChange: (date: Date) => void;
};

/** How long the tapped day is seen in white before the calendar leaves. */
const SEEN_MS = 150;

/** When a new event starts: the day, and the calendar that changes it with one tap. */
export const WhenPicker = ({ date, latest, disabled, onChange }: WhenPickerProps) => {
  const { t } = useTranslation("create");
  const [visible, setVisible] = useState(false);

  const kind = eventDay(date);
  const when = kind === "date" ? formatDate(date) : t(`label.days.${kind}`);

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
          setVisible(true);
        }}
      />
      <DatePickerSheet
        visible={visible}
        onClose={() => setVisible(false)}
        edge={t("when.edge")}
        day={date}
        latest={latest}
        onSet={(day) => {
          onChange(day);
          setTimeout(() => setVisible(false), SEEN_MS);
        }}
      />
    </>
  );
};
