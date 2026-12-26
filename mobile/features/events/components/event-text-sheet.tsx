import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { SettingsTextEdit } from "@/components/ui/settings-text-edit";
import { Controller, type Control } from "react-hook-form";
import type { TextInputProps } from "react-native";
import type { EditEventTextValues } from "../types";

export type EventTextSheetProps = {
  testID: string;
  visible: boolean;
  onClose: () => void;
  title: string;
  label?: string;
  hint?: string;
  placeholder: string;
  accessibilityLabel: string;
  saveLabel: string;
  maxLength: number;
  autoCapitalize?: TextInputProps["autoCapitalize"];
  control: Control<EditEventTextValues>;
  isDirty: boolean;
  isSubmitting: boolean;
  /** Server error from the last save. */
  error?: string;
  onSave: () => void;
};

/** The event's name or its note for guests, edited in a sheet over settings. */
export const EventTextSheet = ({
  testID,
  visible,
  onClose,
  title,
  control,
  error,
  onSave,
  ...edit
}: EventTextSheetProps) => (
  <BottomSheet
    testID={testID}
    visible={visible}
    onClose={onClose}
    kind="task"
    title={title}
    dismissible={!edit.isSubmitting}
  >
    <Controller
      control={control}
      name="text"
      render={({ field, fieldState }) => (
        <SettingsTextEdit
          {...edit}
          value={field.value}
          onChangeText={field.onChange}
          onBlur={field.onBlur}
          onSubmitEditing={onSave}
          error={fieldState.error?.message ?? error}
          onSave={onSave}
        />
      )}
    />
  </BottomSheet>
);
