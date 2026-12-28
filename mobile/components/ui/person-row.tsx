import { MaxTextScale } from "@/constants/text-scale";
import { type ReactNode } from "react";
import { Pressable, Text, useWindowDimensions, View, type PressableProps } from "react-native";
import { EdgePrint } from "./edge-print";

type PersonRowProps = Omit<PressableProps, "children"> & {
  /** Optional list index, 1-based. Omit when the order isn't meaningful. */
  number?: number;
  /** The person's photo, usually an `Avatar`. */
  avatar: ReactNode;
  name: string;
  /** Edge print on the right: the role ("Organizer", "Participant", "Viewer"). */
  roleLabel?: string;
  /**
   * Your own row: edge print after the name (`· you`), same quiet mark as the
   * contact sheet. Pair with `disabled` so the row isn't a button.
   */
  youMark?: string;
  /** A removed person: greyed, for the removed list. */
  gone?: boolean;
};

/** The least width, counted in normal-size text, that fits a name beside the longest role. */
const SIDE_BY_SIDE_MIN = 270;

/** One person in the people list: photo, name, role. With large text the role goes under the name. */
export const PersonRow = ({
  number,
  avatar,
  name,
  roleLabel,
  youMark,
  gone = false,
  className = "",
  disabled,
  onPress,
  ...props
}: PersonRowProps) => {
  const { width, fontScale } = useWindowDimensions();
  const stacked = width / fontScale < SIDE_BY_SIDE_MIN;
  const named = youMark ? `${name}, ${youMark}` : name;
  const label = roleLabel ? `${named}, ${roleLabel}` : named;
  const rowClass = `min-h-14 flex-row items-center gap-3 border-b border-line py-2.5 ${className}`.trim();
  const role = roleLabel ? (
    <EdgePrint maxFontSizeMultiplier={MaxTextScale.titleRow} className="shrink-0">
      {roleLabel}
    </EdgePrint>
  ) : null;
  const body = (
    <>
      {number !== undefined ? <EdgePrint className="w-6">{String(number).padStart(2, "0")}</EdgePrint> : null}
      <View className={gone ? "opacity-35" : ""}>{avatar}</View>
      <View className="min-w-0 flex-1">
        <View className={`flex-row items-center gap-x-1.5 ${stacked ? "flex-wrap" : ""}`.trim()}>
          <Text
            className={`shrink font-sans-medium text-name ${gone ? "text-edge" : "text-text"}`}
            numberOfLines={stacked ? 2 : 1}
          >
            {name}
          </Text>
          {youMark ? (
            <View className="shrink-0 flex-row gap-1.5">
              <EdgePrint>·</EdgePrint>
              <EdgePrint>{youMark}</EdgePrint>
            </View>
          ) : null}
        </View>
        {stacked ? role : null}
      </View>
      {stacked ? null : role}
    </>
  );

  // You (or any inert row): not a button, so it never dims — contrast with people you can open.
  if (disabled || onPress == null) {
    return (
      <View accessibilityLabel={label} className={rowClass}>
        {body}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      className={`${rowClass} active:opacity-60`}
      onPress={onPress}
      {...props}
    >
      {body}
    </Pressable>
  );
};
