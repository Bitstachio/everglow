import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { OptionRow } from "@/components/ui/option-row";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";

type TimeZoneSheetProps = {
  visible: boolean;
  onClose: () => void;
  options: { timeZone: string; place: string; /** The time there now. */ time: string; selected: boolean }[];
  onSelect: (timeZone: string) => void;
  onSave: () => void;
  isSaving: boolean;
  error: string | null;
};

/** Where the event is, by city with the time there now. */
export const TimeZoneSheet = ({ visible, onClose, options, onSelect, onSave, isSaving, error }: TimeZoneSheetProps) => {
  const { t } = useTranslation(["event", "common"]);

  return (
    <BottomSheet
      testID="time-zone-sheet"
      visible={visible}
      onClose={onClose}
      kind="task"
      title={t("event:settings.timeZone")}
      dismissible={!isSaving}
    >
      <Text className="font-sans text-body text-text-2">{t("event:settings.editTimeZone.hint")}</Text>
      <ScrollView style={{ maxHeight: 420 }}>
        <View accessibilityRole="radiogroup">
          {options.map(({ timeZone, place, time, selected }, index) => (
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
      </ScrollView>
      {error ? (
        <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
          {error}
        </Text>
      ) : null}
      <Button title={t("common:actions.save")} onPress={onSave} isLoading={isSaving} disabled={isSaving} />
    </BottomSheet>
  );
};
