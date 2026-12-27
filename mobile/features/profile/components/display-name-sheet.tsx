import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { SettingsTextEdit } from "@/components/ui/settings-text-edit";
import { Controller, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import type { EditDisplayNameValues } from "../types";

/** The longest name the API takes. */
const NAME_MAX_LENGTH = 255;

type DisplayNameSheetProps = {
  visible: boolean;
  onClose: () => void;
  form: UseFormReturn<EditDisplayNameValues>;
  onSave: () => void;
};

/** Your name, as it shows on your photos, edited in a sheet over You. */
export const DisplayNameSheet = ({ visible, onClose, form, onSave }: DisplayNameSheetProps) => {
  const { t } = useTranslation(["you", "common"]);
  const { isDirty, isSubmitting, errors } = form.formState;
  return (
    <BottomSheet
      testID="edit-display-name-sheet"
      visible={visible}
      onClose={onClose}
      kind="task"
      title={t("editCard.title")}
      dismissible={!isSubmitting}
    >
      <Controller
        control={form.control}
        name="name"
        render={({ field, fieldState }) => (
          <SettingsTextEdit
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            onSubmitEditing={onSave}
            placeholder={t("editCard.namePlaceholder")}
            accessibilityLabel={t("editCard.nameA11y")}
            hint={t("editCard.body")}
            error={fieldState.error?.message}
            saveError={errors.root?.server?.message}
            saveLabel={t("common:actions.save")}
            onSave={onSave}
            isDirty={isDirty}
            isSubmitting={isSubmitting}
            autoCapitalize="words"
            autoComplete="name"
            maxLength={NAME_MAX_LENGTH}
          />
        )}
      />
    </BottomSheet>
  );
};
