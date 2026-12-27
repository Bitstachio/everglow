import { SheetFooter } from "@/components/ui/bottom-sheet/sheet-footer";
import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { RuledInput } from "@/components/ui/ruled-input";
import { useTranslation } from "react-i18next";
import { Text, View, type TextInputProps } from "react-native";

type SettingsTextEditProps = Pick<
  TextInputProps,
  | "value"
  | "onChangeText"
  | "onBlur"
  | "onSubmitEditing"
  | "placeholder"
  | "accessibilityLabel"
  | "maxLength"
  | "autoCapitalize"
  | "autoComplete"
> & {
  /** A line under the field, only when it says something the field doesn’t. */
  hint?: string;
  /** Field validation or server error, printed under the line where there is always room for it. */
  error?: string;
  /** For a value that is often longer than one line: see `RuledInput`. */
  maxLines?: number;
  lineBreaks?: boolean;
  saveLabel: string;
  onSave: () => void;
  isDirty: boolean;
  isSubmitting: boolean;
};

/**
 * Short text setting (a name, a description): ruled field, optional hint and
 * Save. Put it in a `BottomSheet` with the setting's name as the title: Save
 * goes in the sheet's footer, above the keyboard. An error moves nothing, and
 * the keyboard stays up while it saves.
 */
export const SettingsTextEdit = ({
  value,
  hint,
  error,
  saveLabel,
  onSave,
  isDirty,
  isSubmitting,
  maxLength,
  ...input
}: SettingsTextEditProps) => {
  const { t } = useTranslation("common");
  const length = value?.length ?? 0;
  const atLimit = maxLength != null && length >= maxLength;

  return (
    <View>
      <View className="gap-1.5">
        <RuledInput
          size="line"
          value={value}
          saving={isSubmitting}
          maxLength={maxLength}
          // The sheet is only this field, so the keyboard comes up with it.
          autoFocus
          returnKeyType={input.lineBreaks ? "default" : "done"}
          {...input}
        />
        {/* As tall as one line of the error (in points), so nothing under it moves when there is one. */}
        <View className="flex-row items-start gap-3" style={{ minHeight: 20 }}>
          <View accessibilityLiveRegion="polite" className="flex-1">
            {error ? (
              <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
                {error}
              </Text>
            ) : null}
          </View>
          {maxLength != null ? (
            <EdgePrint
              tone={atLimit ? "pencil" : "edge"}
              accessibilityLabel={t("a11y.characterCount", { count: length, max: maxLength })}
            >
              {`${length} / ${maxLength}`}
            </EdgePrint>
          ) : null}
        </View>
      </View>

      {hint ? <Text className="mt-4 font-sans text-body text-text-2">{hint}</Text> : null}

      <SheetFooter>
        <Button title={saveLabel} onPress={onSave} isLoading={isSubmitting} disabled={isSubmitting || !isDirty} />
      </SheetFooter>
    </View>
  );
};
