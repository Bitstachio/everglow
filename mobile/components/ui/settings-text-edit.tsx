import { SheetFooter } from "@/components/ui/bottom-sheet/sheet-footer";
import { useSheetRoom } from "@/components/ui/bottom-sheet/use-sheet-room";
import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { RuledInput } from "@/components/ui/ruled-input";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AccessibilityInfo, Keyboard, Platform, Text, View, type TextInput, type TextInputProps } from "react-native";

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
  /** What is wrong with the text, printed under the line where there is always room for it. */
  error?: string;
  /** Why the last save failed, printed above Save. */
  saveError?: string;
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
 * goes in the sheet's footer, above the keyboard, with why the last one failed.
 * What is wrong with the text moves nothing, and the keyboard stays up while it
 * saves.
 */
export const SettingsTextEdit = ({
  value,
  hint,
  error,
  saveError,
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

  const { height: room, atRest } = useSheetRoom();
  const field = useRef<TextInput>(null);
  // Once, so a drag that lets the sheet stay open doesn't bring back a keyboard that was closed.
  const keyboardAsked = useRef(false);
  useEffect(() => {
    if (Platform.OS !== "android" || !atRest || keyboardAsked.current) return;
    keyboardAsked.current = true;
    field.current?.focus();
  }, [atRest]);
  const [fieldHeight, setFieldHeight] = useState(0);
  // Decided once, when the message of a failed save has taken its room: a tap in the text later keeps the keyboard.
  const [messagesShown, setMessagesShown] = useState(0);
  const makeRoom = useEffectEvent(() => {
    if (room < fieldHeight) Keyboard.dismiss();
  });
  useEffect(() => {
    if (messagesShown > 0) makeRoom();
  }, [messagesShown]);

  // Android reads the message by itself (its live region); iOS has to be told.
  useEffect(() => {
    if (saveError && Platform.OS === "ios") {
      AccessibilityInfo.announceForAccessibilityWithOptions(saveError, { queue: true });
    }
  }, [saveError]);

  return (
    <View>
      <View className="gap-1.5">
        <View onLayout={({ nativeEvent }) => setFieldHeight(nativeEvent.layout.height)}>
          <RuledInput
            size="line"
            value={value}
            saving={isSubmitting}
            maxLength={maxLength}
            ref={field}
            // The sheet is only this field, so the keyboard comes up with it. Android shows none for a sheet that
            // is still opening, so there the field takes the focus once the sheet stands still.
            autoFocus={Platform.OS === "ios"}
            returnKeyType={input.lineBreaks ? "default" : "done"}
            {...input}
          />
        </View>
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
        <View accessibilityLiveRegion="polite">
          {saveError ? (
            <Text
              accessibilityRole="alert"
              onLayout={() => setMessagesShown((count) => count + 1)}
              className="pb-2.5 font-sans text-body text-pencil"
            >
              {saveError}
            </Text>
          ) : null}
        </View>
        <Button title={saveLabel} onPress={onSave} isLoading={isSubmitting} disabled={isSubmitting || !isDirty} />
      </SheetFooter>
    </View>
  );
};
