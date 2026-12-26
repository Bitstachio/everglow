import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format-date";
import { useState, type ReactNode } from "react";
import { DatePickerCard, type DatePickerCardProps } from "./date-picker-card/date-picker-card";

type DatePickerSheetProps = Pick<DatePickerCardProps, "day" | "earliest" | "latest"> & {
  edge: string;
  visible: boolean;
  onClose: () => void;
  /** Optional lines for the day picked so far, such as who will see the new date. */
  noteFor?: (day: Date) => ReactNode;
  /** The button: "Move to Sat, 14 Nov". Without it, the first tap on a day sets it. */
  setLabel?: (day: string) => string;
  onSet: (day: Date) => void;
  /** Disable the button while a move is saving. */
  isSetting?: boolean;
};

/** The calendar in its sheet. Each opening starts from `day`, not from what was tapped last time. */
export const DatePickerSheet = ({
  visible,
  onClose,
  edge,
  day,
  earliest,
  latest,
  noteFor,
  setLabel,
  onSet,
  isSetting = false,
}: DatePickerSheetProps) => {
  const [wasVisible, setWasVisible] = useState(visible);
  const [opening, setOpening] = useState(0);
  const [picked, setPicked] = useState(day);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setOpening(opening + 1);
      setPicked(day);
    }
  }

  const pickAndSet = (tapped: Date) => {
    setPicked(tapped);
    onSet(tapped);
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      kind="confirm"
      accessibilityLabel={edge}
      footer={
        setLabel ? (
          <Button
            testID="date-picker-set"
            title={setLabel(formatDate(picked))}
            onPress={() => onSet(picked)}
            isLoading={isSetting}
            disabled={isSetting}
          />
        ) : undefined
      }
    >
      <DatePickerCard
        key={opening}
        edge={edge}
        day={picked}
        earliest={earliest}
        latest={latest}
        note={noteFor?.(picked)}
        onPick={setLabel ? setPicked : pickAndSet}
        once={!setLabel}
      />
    </BottomSheet>
  );
};
