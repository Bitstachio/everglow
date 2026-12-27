import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format-date";
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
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
  /** A move is being saved: the sheet stays open and nothing in it changes. */
  isSetting?: boolean;
  /** Why the day couldn't be set, next to the button so it is always in view. */
  error?: string | null;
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
  error,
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
      dismissible={!isSetting}
      footer={
        setLabel ? (
          <View className="gap-4">
            {error ? (
              <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
                {error}
              </Text>
            ) : null}
            <Button
              testID="date-picker-set"
              title={setLabel(formatDate(picked))}
              onPress={() => onSet(picked)}
              isLoading={isSetting}
              disabled={isSetting}
            />
          </View>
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
        locked={isSetting}
      />
    </BottomSheet>
  );
};
