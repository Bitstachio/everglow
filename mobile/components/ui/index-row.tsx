import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { EdgePrint } from "./edge-print";

type IndexRowProps = {
  label: string;
  /** Edge print on the right: the current value, a count or a state. */
  value?: string;
  /** The value is something for the person to do, such as reports to check: it's yellow. */
  valueNeedsYou?: boolean;
  /** Drawn in the value's place, such as people's faces. Screen readers still get the `value`. */
  picture?: ReactNode;
  /** Opens the row. Without it there is nowhere else to read the value, so it's shown in full, on as many lines as it takes. */
  onPress?: () => void;
  disabled?: boolean;
  /** The first row of an index: a heavier rule above it. */
  first?: boolean;
  /** Has to wait, such as Delete while the event is open: the row dims. Not for a row that works: gray reads as off. */
  muted?: boolean;
  /** Can't be undone, such as Delete account: the row is red. */
  danger?: boolean;
  /** Done on the spot, such as Sign out: no "›", since it opens nothing. */
  action?: boolean;
  /**
   * The value is someone's own words or an address (event name, description,
   * email): body text, as written. Leave off for counts, dates and states, which
   * stay edge print.
   */
  preserveCase?: boolean;
  /**
   * Which side gives way when both don't fit. A setting's value (a name, a
   * note) shortens by default; `label` for a row named by a roll's title, so
   * its state stays whole.
   */
  truncate?: "label" | "value";
};

/**
 * One line of an index, like the back of a contact sheet: a label in edge
 * print on the left, its value on the right, "›" when it opens somewhere.
 */
export const IndexRow = ({
  label,
  value,
  valueNeedsYou = false,
  picture,
  onPress,
  disabled = false,
  first = false,
  muted = false,
  danger = false,
  action = false,
  preserveCase = false,
  truncate = "value",
}: IndexRowProps) => {
  const tone = danger ? "pencil" : muted ? "edge" : "text";
  const arrow = Boolean(onPress) && !action;
  const hasRightContent = Boolean(value || picture);
  const capLabel = truncate === "value" && hasRightContent;
  const hasValueText = Boolean(value && !picture);
  const className = [
    "flex-row items-center justify-between gap-4 border-b border-line py-4.25",
    first ? "border-t-2 border-t-text" : "",
    onPress ? "active:bg-sheet" : "",
    disabled ? "opacity-50" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const content = (
    <>
      <EdgePrint tone={tone} numberOfLines={1} className={capLabel ? "max-w-[50%] shrink-0" : "min-w-0 flex-1"}>
        {label}
      </EdgePrint>
      {/* Taller than a line of text, so its margins keep the row at its height. */}
      {picture ? <View className="-my-3 ml-auto">{picture}</View> : null}
      {hasValueText && preserveCase ? (
        // Its lines are taller than the label's, so here too margins keep the row at its height.
        <Text
          numberOfLines={onPress ? 1 : undefined}
          className={`min-w-0 flex-1 text-right font-sans text-body text-text ${onPress ? "-my-3" : "-my-0.5"}`}
        >
          {value}
        </Text>
      ) : hasValueText ? (
        <EdgePrint
          tone={tone}
          numberOfLines={onPress ? 1 : undefined}
          className={truncate === "value" ? "min-w-0 flex-1 text-right" : "shrink"}
        >
          {valueNeedsYou ? <Text className="text-attention">{value}</Text> : value}
        </EdgePrint>
      ) : null}
      {/* On its own, so a long value is cut before it. After a value it sits one space away, not a whole gap. */}
      {arrow ? (
        <EdgePrint tone={tone} className={hasValueText ? "-ml-4 shrink-0" : "shrink-0"}>
          {hasValueText ? " ›" : "›"}
        </EdgePrint>
      ) : null}
    </>
  );

  if (!onPress) {
    return (
      <View
        accessible
        accessibilityLabel={value ? `${label}, ${value}` : label}
        accessibilityState={disabled ? { disabled } : undefined}
        className={className}
      >
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={className}
    >
      {content}
    </Pressable>
  );
};
