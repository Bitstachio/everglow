import { type ReactNode } from "react";
import { Pressable, Text, View, type PressableProps } from "react-native";
import { EdgePrint } from "./edge-print";

type PersonRowProps = Omit<PressableProps, "children"> & {
  /** Optional list index, 1-based. Omit when the order isn't meaningful. */
  number?: number;
  /** The person's photo, usually an `Avatar`. */
  avatar: ReactNode;
  name: string;
  /** Edge print on the right: the role ("Organizer", "Participant", "Viewer"). */
  roleLabel?: string;
  /** A removed person: greyed, for the removed list. */
  gone?: boolean;
};

/** One person in the people list: photo, name, role. */
export const PersonRow = ({
  number,
  avatar,
  name,
  roleLabel,
  gone = false,
  className = "",
  ...props
}: PersonRowProps) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={roleLabel ? `${name}, ${roleLabel}` : name}
    className={`min-h-14 flex-row items-center gap-3 border-b border-line py-2.5 active:bg-sheet ${className}`.trim()}
    {...props}
  >
    {number !== undefined ? <EdgePrint className="w-6">{String(number).padStart(2, "0")}</EdgePrint> : null}
    <View className={gone ? "opacity-35" : ""}>{avatar}</View>
    <Text className={`flex-1 font-sans-medium text-name ${gone ? "text-edge" : "text-text"}`} numberOfLines={1}>
      {name}
    </Text>
    {roleLabel ? <EdgePrint>{roleLabel}</EdgePrint> : null}
  </Pressable>
);
