import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { useState } from "react";
import { DatePickerCard, type DatePickerCardProps } from "./date-picker-card/date-picker-card";

type DatePickerSheetProps = DatePickerCardProps & { edge: string; visible: boolean; onClose: () => void };

/** The calendar in its sheet. Each opening starts from `day`, not from what was tapped last time. */
export const DatePickerSheet = ({ visible, onClose, ...card }: DatePickerSheetProps) => {
  const [wasVisible, setWasVisible] = useState(visible);
  const [opening, setOpening] = useState(0);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setOpening(opening + 1);
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      kind="confirm"
      accessibilityLabel={card.edge}
      dismissible={!card.isSetting}
    >
      <DatePickerCard key={opening} {...card} />
    </BottomSheet>
  );
};
