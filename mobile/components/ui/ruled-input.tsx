import { cn } from "@/lib/cn";
import { colorTokens } from "@/theme/tokens";
import { forwardRef, type ReactNode } from "react";
import { Text, TextInput, useWindowDimensions, View, type TextInputProps } from "react-native";

type RuledInputSize = "name" | "handle" | "title" | "link" | "line";

type RuledInputProps = Omit<TextInputProps, "className" | "style"> & {
  /** From a step's one big value (`name`) down to a short setting (`line`). */
  size: RuledInputSize;
  /** Printed before the value, dimmed: "@". */
  prefix?: string;
  /** Right of the value: Checking…, Available, Taken. Pass null while there is none, to keep its place free. */
  status?: ReactNode;
  /**
   * The value is being saved: typing is ignored. The field stays editable,
   * because a field that stops being editable closes the keyboard.
   */
  saving?: boolean;
  /**
   * Grows with the text up to this many lines, then scrolls inside. With large
   * text it stops sooner, so what is under it stays above the keyboard. Left
   * out, it's one line that never grows.
   */
  maxLines?: number;
  /**
   * With `maxLines`: Return starts a new line. Left out, the value stays one
   * line of text that only wraps: Return submits, and a pasted line break
   * becomes a space.
   */
  lineBreaks?: boolean;
};

// One line's height is fixed and in points: the sizes have no line height, so the field
// never re-measures when the placeholder gives way to text, and h-* classes
// render smaller than their name (EV-165), short of the descenders. They grow
// with the phone's text size, or large text would be cut off.
// `line` is what each line takes once there are several: the size's own line height, or 1.25 of the letters, as
// Funnel Display has it, rounded up so the tails of the last line aren't cut.
const SIZES: Record<RuledInputSize, { text: string; height: number; line: number; rule: string }> = {
  name: { text: "text-input-name", height: 42, line: 50, rule: "pb-2" },
  handle: { text: "text-input-handle", height: 31.5, line: 35, rule: "pb-2" },
  title: { text: "text-title-slip", height: 32, line: 30, rule: "pb-2 pt-2.5" },
  link: { text: "text-lg", height: 24.5, line: 23, rule: "pb-2" },
  line: { text: "text-input-line", height: 24, line: 23, rule: "pb-2 pt-2.5" },
};

// Nine letters of edge print, "Checking…" and "Available", in points. Kept free from the start: a field that
// gets narrower when the status comes moves a long value while it is being typed.
const STATUS_WIDTH = 71;

/**
 * One value on a ruled line, typed in Funnel Display with a pencil caret. The
 * rule and placeholder stay dim until something is typed. A value that is often
 * longer than the line gets `maxLines`, so it can be read while it is typed.
 */
export const RuledInput = forwardRef<TextInput, RuledInputProps>(
  ({ size, prefix, status, saving = false, maxLines = 1, lineBreaks = false, value, onChangeText, ...props }, ref) => {
    const { text, height, line, rule } = SIZES[size];
    const several = maxLines > 1;
    const change =
      several && !lineBreaks ? (typed: string) => onChangeText?.(typed.replace(/\s*[\r\n]+\s*/g, " ")) : onChangeText;
    const { fontScale } = useWindowDimensions();
    const textScale = Math.max(1, fontScale);
    const lines = Math.max(2, Math.round(maxLines / textScale));
    return (
      <View
        className={cn("flex-row items-center gap-2 border-b-2", rule, value ? "border-text" : "border-outline-soft")}
      >
        {prefix ? <Text className="font-display text-title-slip text-outline">{prefix}</Text> : null}
        <TextInput
          ref={ref}
          value={value}
          onChangeText={saving ? undefined : change}
          placeholderTextColor={colorTokens.outline}
          keyboardAppearance="dark"
          selectionColor={colorTokens.pencil}
          cursorColor={colorTokens.pencil}
          className={cn("flex-1 p-0 font-display text-text", text)}
          style={
            several
              ? { minHeight: height * textScale, maxHeight: line * lines * textScale }
              : { height: height * textScale }
          }
          {...(several && {
            multiline: true,
            textAlignVertical: "top",
            submitBehavior: lineBreaks ? "newline" : "submit",
          })}
          {...props}
        />
        {status === undefined ? null : (
          <View className="items-end" style={{ minWidth: STATUS_WIDTH * textScale }}>
            {status}
          </View>
        )}
      </View>
    );
  },
);
RuledInput.displayName = "RuledInput";
