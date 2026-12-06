import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { cn } from "@/lib/cn";
import { colorTokens } from "@/theme/tokens";
import { useTranslation } from "react-i18next";
import { KeyboardAvoidingView, Platform, Text, TextInput, View, type TextInputProps } from "react-native";

type SettingsTextEditProps = Pick<
  TextInputProps,
  | "value"
  | "onChangeText"
  | "onBlur"
  | "onSubmitEditing"
  | "editable"
  | "placeholder"
  | "accessibilityLabel"
  | "maxLength"
  | "autoCapitalize"
  | "autoComplete"
> & {
  /** Optional edge label above the ruled line. */
  label?: string;
  /** A line under the field, only when it says something the field doesn’t. */
  hint?: string;
  /** Field validation or server error. */
  error?: string;
  saveLabel: string;
  onSave: () => void;
  isDirty: boolean;
  isSubmitting: boolean;
};

/**
 * Short text setting (a name, a note): optional label, ruled field, optional hint
 * and Save. Put it in a `BottomSheet` with the setting's name as the title. It rides
 * above the keyboard while typing.
 */
export const SettingsTextEdit = ({
  label,
  value,
  hint,
  error,
  saveLabel,
  onSave,
  isDirty,
  isSubmitting,
  editable = true,
  maxLength,
  ...input
}: SettingsTextEditProps) => {
  const { t } = useTranslation("common");
  const length = value?.length ?? 0;
  const atLimit = maxLength != null && length >= maxLength;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View className="gap-1.5">
        {label ? <EdgePrint>{label}</EdgePrint> : null}
        <View className={cn("border-b-2 pb-2 pt-2.5", value ? "border-text" : "border-outline-soft")}>
          <TextInput
            value={value}
            editable={editable && !isSubmitting}
            maxLength={maxLength}
            // The sheet is only this field, so the keyboard comes up with it.
            autoFocus
            placeholderTextColor={colorTokens.outline}
            returnKeyType="done"
            keyboardAppearance="dark"
            selectionColor={colorTokens.pencil}
            cursorColor={colorTokens.pencil}
            className="p-0 font-display text-input-line text-text"
            // In points: h-6 renders at 21 (EV-165), short of the 18px line with its descenders.
            style={{ height: 24 }}
            {...input}
          />
        </View>
        {maxLength != null ? (
          <EdgePrint
            className="self-end"
            tone={atLimit ? "pencil" : "edge"}
            accessibilityLabel={t("a11y.characterCount", { count: length, max: maxLength })}
          >
            {`${length} / ${maxLength}`}
          </EdgePrint>
        ) : null}
      </View>

      {hint ? <Text className="mt-4 font-sans text-body text-text-2">{hint}</Text> : null}
      {error ? (
        <Text accessibilityRole="alert" className="mt-1.5 font-sans text-body text-pencil">
          {error}
        </Text>
      ) : null}

      <View className="mt-6">
        <Button
          title={saveLabel}
          mark="✓"
          onPress={onSave}
          isLoading={isSubmitting}
          disabled={isSubmitting || !isDirty}
        />
      </View>
    </KeyboardAvoidingView>
  );
};
