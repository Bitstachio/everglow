import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { DialogCard } from "@/components/ui/dialog-card";

type GalleryDeleteDialogProps = {
  count: number;
  /** Selected too, but someone else's, so they stay. */
  othersStay?: number;
  /** While the answer is awaited, where it is. The gallery doesn't: its photos go at the tap. */
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * Confirm deleting one or more photos. Put it in a `BottomSheet` with
 * `kind="confirm"`.
 */
export const GalleryDeleteDialog = ({ count, othersStay = 0, busy, onConfirm, onCancel }: GalleryDeleteDialogProps) => {
  const { t } = useTranslation("event");
  return (
    <DialogCard
      title={t("gallery.deleteTitle", { count })}
      body={
        othersStay > 0
          ? `${t("gallery.deleteBody", { count })} ${t("gallery.deleteOthersStay", { count: othersStay })}`
          : t("gallery.deleteBody", { count })
      }
      actions={
        <>
          <Button title={t("viewer.deleteConfirm", { count })} variant="danger" isLoading={busy} onPress={onConfirm} />
          <Button title={t("viewer.deleteCancel", { count })} variant="secondary" disabled={busy} onPress={onCancel} />
        </>
      }
    />
  );
};
