import { Button } from "@/components/ui/button";
import { DialogCard } from "@/components/ui/dialog-card";
import { useTranslation } from "react-i18next";

type NeedOrganizerDialogProps = {
  onOpenPeople: () => void;
  onStay: () => void;
};

/** Last organizer with others on the roll: leave waits until someone else is organizer. */
export const NeedOrganizerDialog = ({ onOpenPeople, onStay }: NeedOrganizerDialogProps) => {
  const { t } = useTranslation("event");

  return (
    <DialogCard title={t("leave.needOrganizer.title")} body={t("leave.needOrganizer.body")}>
      <Button title={t("leave.needOrganizer.openPeople")} mark="▸" onPress={onOpenPeople} />
      <Button title={t("leave.needOrganizer.stay")} variant="secondary" mark="‹" onPress={onStay} />
    </DialogCard>
  );
};
