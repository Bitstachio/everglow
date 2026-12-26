import { EdgePrint } from "@/components/ui/edge-print";
import { DurationOption } from "@/components/ui/duration-option";
import type { ReactNode } from "react";
import { View } from "react-native";

export type DurationValue = { days: number; name: string; accessibilityLabel: string };

type DurationChoiceProps = {
  heading: string;
  /** Edge print under each number, "day roll". */
  unit: string;
  /** The gallery lengths the plan offers, from the API. */
  options: DurationValue[];
  selected: number | null;
  onSelect: (days: number) => void;
  disabled?: boolean;
  /** "Photos kept until Sat, 14 Nov", once there is a date. */
  removed?: ReactNode;
};

/** Film: how long people can add photos, and when the photos go. */
export const DurationChoice = ({
  heading,
  unit,
  options,
  selected,
  onSelect,
  disabled = false,
  removed,
}: DurationChoiceProps) => (
  <View>
    <EdgePrint className="mb-2.5" numberOfLines={1} adjustsFontSizeToFit>
      {heading}
    </EdgePrint>
    <View accessibilityRole="radiogroup" className="flex-row gap-2">
      {options.map((option) => (
        <DurationOption
          key={option.days}
          days={option.days}
          name={option.name}
          label={unit}
          selected={option.days === selected}
          disabled={disabled}
          accessibilityLabel={option.accessibilityLabel}
          onPress={() => onSelect(option.days)}
        />
      ))}
    </View>
    {removed ? <EdgePrint className="mt-3">{removed}</EdgePrint> : null}
  </View>
);
