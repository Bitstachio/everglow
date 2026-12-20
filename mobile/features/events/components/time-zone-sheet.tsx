import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { FilterSheetLabel } from "@/components/ui/filter-sheet-label";
import { OptionRow } from "@/components/ui/option-row";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View, type LayoutRectangle } from "react-native";
import { endMidRow } from "../lib/end-mid-row";

type TimeZoneChoice = { timeZone: string; place: string; /** The time there now. */ time: string; selected: boolean };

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
  error: string | null;
};

const MAX_LIST_HEIGHT = 440;

/** The end of the list fades out: there is more. */
const Fade = () => (
  <View
    pointerEvents="none"
    className="absolute bottom-0 left-0 right-0 h-8"
    style={{ experimental_backgroundImage: "linear-gradient(to bottom, rgba(21,21,21,0) 0%, rgba(21,21,21,1) 100%)" }}
  />
);

const TimeZoneList = ({ groups, onSelect, disabled }: TimeZoneListProps) => {
  const { t } = useTranslation("event");
  // How much height the sheet leaves the list, and where its first row under a heading is.
  const [height, setHeight] = useState(MAX_LIST_HEIGHT);
  const [row, setRow] = useState<LayoutRectangle | null>(null);

  return (
    <View className="shrink">
      <ScrollView
        testID="time-zone-list"
        className="shrink grow-0"
        contentContainerClassName="pb-8"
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
                  meta={time}
                  selected={selected}
                  disabled={disabled}
                  className={index === 0 ? "border-t-0" : undefined}
                  onPress={() => onSelect(timeZone)}
                  onLayout={
                    groupIndex === 1 && index === 0 ? ({ nativeEvent }) => setRow(nativeEvent.layout) : undefined
                  }
                />
              ))}
            </Fragment>
          ))}
        </View>
      </ScrollView>
      <Fade />
    </View>
  );
};

/** Where the event is, by city with the time there now. */
export const TimeZoneSheet = ({ visible, onClose, groups, onSelect, onSave, isSaving, error }: TimeZoneSheetProps) => {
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
      {error ? (
        <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
          {error}
        </Text>
      ) : null}
      <Button title={t("common:actions.save")} onPress={onSave} isLoading={isSaving} disabled={isSaving} />
    </BottomSheet>
  );
};
