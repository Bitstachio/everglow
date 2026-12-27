import { DurationOption } from "@/components/ui/duration-option";
import { EdgePrint } from "@/components/ui/edge-print";
import { formatDate } from "@/lib/format-date";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { PhotosKeptUntil } from "./photos-kept-until";

type DurationChoiceProps = {
  heading: string;
  /** The gallery lengths the plan offers, in days, from the API. */
  options: number[];
  selected: number | null;
  onSelect: (days: number) => void;
  disabled?: boolean;
  /** The last day of an event this many days long. */
  closesAfter: (days: number) => Date | null;
};

/** How long people can add photos, and when the photos go. */
export const DurationChoice = ({
  heading,
  options,
  selected,
  onSelect,
  disabled = false,
  closesAfter,
}: DurationChoiceProps) => {
  const { t } = useTranslation("create");
  return (
    <View>
      <EdgePrint className="mb-2.5">{heading}</EdgePrint>
      <View accessibilityRole="radiogroup" className="flex-row gap-2">
        {options.map((days) => {
          const closesAt = closesAfter(days);
          return (
            <DurationOption
              key={days}
              days={days}
              label={t("duration.unit")}
              selected={days === selected}
              disabled={disabled}
              accessibilityLabel={t("duration.a11y", { count: days, closes: closesAt ? formatDate(closesAt) : "" })}
              onPress={() => onSelect(days)}
            />
          );
        })}
      </View>
      {selected === null ? null : <PhotosKeptUntil closesAt={closesAfter(selected)} className="mt-3" />}
    </View>
  );
};
