import { MaxTextScale } from "@/constants/text-scale";
import { SheetFooter } from "@/components/ui/bottom-sheet/sheet-footer";
import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { OptionRow } from "@/components/ui/option-row";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import type { AccessLevel } from "../types";
import { ROLE_KEY } from "../lib/role-labels";

const ROLES = ["ORGANIZER", "PARTICIPANT", "VIEWER"] as const satisfies readonly AccessLevel[];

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
 * Pick Organizer, Participant or Viewer for the person named in edge print.
 * Put it in a `BottomSheet` with `kind="task"`, which carries the title.
 * Promoting someone carries its warning on the Organizer option, so Save is
 * the confirmation.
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
  const { t } = useTranslation(["event", "common"]);

  return (
    <View className="gap-2">
      <EdgePrint maxFontSizeMultiplier={MaxTextScale.dialogEdge}>{t("role.edge", { name, username })}</EdgePrint>
      <View accessibilityRole="radiogroup" className="mb-0.5">
        {ROLES.map((accessLevel) => (
          <OptionRow
            key={accessLevel}
            title={t(ROLE_KEY[accessLevel])}
            description={
              // Making someone an organizer hands over the event, so that option says so before Save.
              accessLevel === "ORGANIZER" && current !== "ORGANIZER"
                ? t("role.organizerWarning")
                : t(ROLE_BODY[accessLevel])
            }
            selected={selected === accessLevel}
            disabled={busy}
            onPress={() => onSelect(accessLevel)}
          />
        ))}
      </View>
      <SheetFooter>
        <Button
          title={t("common:actions.save")}
          isLoading={busy}
          disabled={busy || selected === current}
          onPress={onSave}
        />
      </SheetFooter>
    </View>
  );
};
