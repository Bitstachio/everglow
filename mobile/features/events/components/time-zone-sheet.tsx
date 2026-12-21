import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { FilterSheetLabel } from "@/components/ui/filter-sheet-label";
import { OptionRow } from "@/components/ui/option-row";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View, type LayoutRectangle } from "react-native";
import { endMidRow } from "../lib/end-mid-row";

type TimeZoneChoice = {
  timeZone: string;
  place: string;
  /** The time there now; null when the phone doesn't know the zone. */
  time: string | null;
  selected: boolean;
};

type TimeZoneListProps = {
  groups: { heading: string | null; choices: TimeZoneChoice[] }[];
  onSelect: (timeZone: string) => void;
  disabled: boolean;
};

type TimeZoneSheetProps = {
  visible: boolean;
  onClose: () => void;
  groups: TimeZoneListProps["groups"];
  onSelect: (timeZone: string) => void;
  onSave: () => void;
  isSaving: boolean;
  /** What saving the chosen place will also do, when it opens the event at once. */
  notice: string | null;
  error: string | null;
};

const MAX_LIST_HEIGHT = 440;

const TimeZoneList = ({ groups, onSelect, disabled }: TimeZoneListProps) => {
  const { t } = useTranslation("event");
  // How much height the sheet leaves the list, and where its second row under a heading is: the first has no line above it.
  const [height, setHeight] = useState(MAX_LIST_HEIGHT);
  const [row, setRow] = useState<LayoutRectangle | null>(null);

  return (
    <ScrollView
      testID="time-zone-list"
      className="shrink grow-0"
      style={{ maxHeight: row ? endMidRow(height, row) : MAX_LIST_HEIGHT }}
      onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
    >
      <View accessibilityRole="radiogroup">
        <Text className="pb-3 font-sans text-body text-text-2">{t("settings.editTimeZone.hint")}</Text>
        {groups.map(({ heading, choices }, groupIndex) => (
          <Fragment key={groupIndex}>
            {heading ? (
              <FilterSheetLabel accessibilityRole="header" className="pb-2 pt-6">
                {heading}
              </FilterSheetLabel>
            ) : null}
            {choices.map(({ timeZone, place, time, selected }, index) => (
              <OptionRow
                key={timeZone}
                title={place}
                meta={time ?? undefined}
                selected={selected}
                disabled={disabled}
                className={index === 0 ? "border-t-0" : undefined}
                onPress={() => onSelect(timeZone)}
                onLayout={groupIndex === 1 && index === 1 ? ({ nativeEvent }) => setRow(nativeEvent.layout) : undefined}
              />
            ))}
          </Fragment>
        ))}
      </View>
    </ScrollView>
  );
};

/** Where the event is, by city with the time there now. */
export const TimeZoneSheet = ({
  visible,
  onClose,
  groups,
  onSelect,
  onSave,
  isSaving,
  notice,
  error,
}: TimeZoneSheetProps) => {
  const { t } = useTranslation(["event", "common"]);

  return (
    <BottomSheet
      testID="time-zone-sheet"
      visible={visible}
      onClose={onClose}
      kind="task"
      title={t("event:settings.timeZone")}
      hasList
      dismissible={!isSaving}
    >
      <TimeZoneList groups={groups} onSelect={onSelect} disabled={isSaving} />
      {notice ? <Text className="font-sans text-body text-text-1">{notice}</Text> : null}
      {error ? (
        <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
          {error}
        </Text>
      ) : null}
      <Button title={t("common:actions.save")} onPress={onSave} isLoading={isSaving} disabled={isSaving} />
    </BottomSheet>
  );
};
