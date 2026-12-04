import { Button } from "@/components/ui/button";
import { OptionRow } from "@/components/ui/option-row";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import type { AccessLevel } from "../types";

const ROLES = ["ORGANIZER", "PARTICIPANT", "VIEWER"] as const satisfies readonly AccessLevel[];

type ChangeRoleDialogProps = {
  /** Their role right now on this event. */
  current: AccessLevel;
  selected: AccessLevel;
  busy?: boolean;
  onSelect: (accessLevel: AccessLevel) => void;
  onSave: () => void;
};

/**
 * Pick Organizer, Participant or Viewer. The sheet chrome carries the title
 * and close control; saving an organizer promotion asks once more first.
 */
export const ChangeRoleDialog = ({ current, selected, busy = false, onSelect, onSave }: ChangeRoleDialogProps) => {
  const { t } = useTranslation("event");

  return (
    <View>
      <View accessibilityRole="radiogroup" className="mb-2.5">
        {ROLES.map((accessLevel) => (
          <OptionRow
            key={accessLevel}
            title={t(`role.${accessLevel.toLowerCase()}`)}
            description={t(`role.${accessLevel.toLowerCase()}Body`)}
            selected={selected === accessLevel}
            disabled={busy}
            onPress={() => onSelect(accessLevel)}
          />
        ))}
      </View>
      <Button
        title={t("role.save")}
        mark="✓"
        isLoading={busy}
        disabled={busy || selected === current}
        onPress={onSave}
      />
    </View>
  );
};
