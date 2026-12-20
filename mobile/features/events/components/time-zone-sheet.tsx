import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { FilterSheetLabel } from "@/components/ui/filter-sheet-label";
import { OptionRow } from "@/components/ui/option-row";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";

type TimeZoneChoice = { timeZone: string; place: string; /** The time there now. */ time: string; selected: boolean };

type TimeZoneSheetProps = {
  visible: boolean;
  onClose: () => void;
  groups: { heading: string | null; choices: TimeZoneChoice[] }[];
  onSelect: (timeZone: string) => void;
  onSave: () => void;
  isSaving: boolean;
  error: string | null;
};

// Ends in the middle of a row, so the list doesn't look finished.
const LIST_HEIGHT = 432;

/** The end of the list fades out wherever a small screen cuts it: there is more. */
const Fade = () => (
  <View
    pointerEvents="none"
    className="absolute bottom-0 left-0 right-0 h-8"
    style={{ experimental_backgroundImage: "linear-gradient(to bottom, rgba(21,21,21,0) 0%, rgba(21,21,21,1) 100%)" }}
  />
);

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
      <View className="shrink">
        <ScrollView
          testID="time-zone-list"
          className="shrink grow-0"
          contentContainerClassName="pb-8"
          style={{ maxHeight: LIST_HEIGHT }}
        >
          <Text className="pb-3 font-sans text-body text-text-2">{t("event:settings.editTimeZone.hint")}</Text>
          <View accessibilityRole="radiogroup">
            {groups.map(({ heading, choices }) => (
              <View key={heading}>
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
                    disabled={isSaving}
                    className={index === 0 ? "border-t-0" : undefined}
                    onPress={() => onSelect(timeZone)}
                  />
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
        <Fade />
      </View>
      {error ? (
        <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
          {error}
        </Text>
      ) : null}
      <Button title={t("common:actions.save")} onPress={onSave} isLoading={isSaving} disabled={isSaving} />
    </BottomSheet>
  );
};
