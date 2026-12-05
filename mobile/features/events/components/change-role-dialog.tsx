import { Button } from "@/components/ui/button";
import { DialogCard } from "@/components/ui/dialog-card";
import { OptionRow } from "@/components/ui/option-row";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import type { AccessLevel } from "../types";

const ROLES = ["ORGANIZER", "PARTICIPANT", "VIEWER"] as const satisfies readonly AccessLevel[];

const ROLE_TITLE = {
  ORGANIZER: "role.organizer",
  PARTICIPANT: "role.participant",
  VIEWER: "role.viewer",
} as const satisfies Record<AccessLevel, string>;

const ROLE_BODY = {
  ORGANIZER: "role.organizerBody",
  PARTICIPANT: "role.participantBody",
  VIEWER: "role.viewerBody",
} as const satisfies Record<AccessLevel, string>;

type ChangeRoleDialogProps = {
  /** Whose role this is, for the edge print. */
  name: string;
  username: string;
  /** Their role right now on this event. */
  current: AccessLevel;
  selected: AccessLevel;
  busy?: boolean;
  onSelect: (accessLevel: AccessLevel) => void;
  onSave: () => void;
};

/**
 * Pick Organizer, Participant or Viewer, on the same slip as every other
 * confirmation. Saving an organizer promotion asks once more first.
 */
export const ChangeRoleDialog = ({
  name,
  username,
  current,
  selected,
  busy = false,
  onSelect,
  onSave,
}: ChangeRoleDialogProps) => {
  const { t } = useTranslation("event");

  return (
    <DialogCard edge={t("role.edge", { name, username })} title={t("role.change")}>
      <View accessibilityRole="radiogroup">
        {ROLES.map((accessLevel) => (
          <OptionRow
            key={accessLevel}
            title={t(ROLE_TITLE[accessLevel])}
            description={t(ROLE_BODY[accessLevel])}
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
    </DialogCard>
  );
};
