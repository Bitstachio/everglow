import { Button } from "@/components/ui/button";
import { DialogCard } from "@/components/ui/dialog-card";
import { useTranslation } from "react-i18next";

type PromoteOrganizerDialogProps = {
  name: string;
  username: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * Confirm before giving someone organizer powers, on the same slip as every
 * other confirmation. Put it in a `BottomSheet` with `kind="confirm"`.
 */
export const PromoteOrganizerDialog = ({
  name,
  username,
  busy = false,
  onConfirm,
  onCancel,
}: PromoteOrganizerDialogProps) => {
  const { t } = useTranslation(["event", "common"]);

  return (
    <DialogCard edge={t("role.edge", { name, username })} title={t("role.promoteTitle")} body={t("role.promoteBody")}>
      <Button title={t("role.promoteConfirm")} isLoading={busy} onPress={onConfirm} />
      <Button title={t("common:actions.cancel")} variant="secondary" disabled={busy} onPress={onCancel} />
    </DialogCard>
  );
};
