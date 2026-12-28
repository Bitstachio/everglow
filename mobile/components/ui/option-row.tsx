import { cn } from "@/lib/cn";
import { Pressable, Text, View, type PressableProps } from "react-native";
import { FirstLineMark } from "./first-line-mark";

type OptionRowProps = Omit<PressableProps, "children"> & {
  title: string;
  /** Muted trailing copy on the title line, e.g. a count in parentheses. */
  meta?: string;
  /** What choosing this does. */
  description?: string;
  selected: boolean;
  /**
   * Multi-select: square mark and checkbox a11y. Default: one-of-many radio.
   */
  multiple?: boolean;
};

/**
 * One choice in a set: a role, or what happens to someone's photos. A mark,
 * the choice, and what it means. Group radio rows in a `radiogroup` view;
 * pass `multiple` for a checklist.
 */
export const OptionRow = ({
  title,
  meta,
  description,
  selected,
  multiple = false,
  disabled = false,
  className = "",
  ...props
}: OptionRowProps) => (
  <Pressable
    accessibilityRole={multiple ? "checkbox" : "radio"}
    accessibilityState={{ checked: selected, disabled: Boolean(disabled) }}
    accessibilityLabel={description ? `${title}. ${description}` : meta ? `${title} ${meta}` : title}
    disabled={disabled}
    className={cn(
      "min-h-12 flex-row items-start gap-3 border-t border-sprocket py-3.5 active:opacity-60",
      disabled && "opacity-50",
      className,
    )}
    {...props}
  >
    <FirstLineMark beside={multiple ? "body" : "name"}>
      <View
        className={[
          "size-4.5 border-text",
          multiple ? "rounded-sm" : "rounded-full",
          selected ? (multiple ? "border-2 bg-text" : "border-5") : "border-2",
        ].join(" ")}
      />
    </FirstLineMark>
    <View className="flex-1 gap-0.5">
      {/* Radios are a short set of decisions (semibold name); checklists sit under a sheet title and stay body. */}
      <Text className={multiple ? "font-sans text-body text-text" : "font-sans-semibold text-name text-text"}>
        {title}
        {meta ? <Text className="font-sans text-body text-text-2">{` ${meta}`}</Text> : null}
      </Text>
      {description ? <Text className="font-sans text-body text-text-2">{description}</Text> : null}
    </View>
  </Pressable>
);
