import { useTranslation } from "react-i18next";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { BlockDialog } from "@/features/moderation/components/block-dialog";

/** Asks before a photo's owner is blocked, over the open photo or the grid. */
export const BlockOwnerSheet = ({
  blocking,
  onCancel,
  onConfirm,
}: {
  /** Whose block is being confirmed, if anyone's. */
  blocking: { name: string; busy: boolean; error: string | null } | null;
  onCancel: () => void;
  onConfirm: () => void;
}) => {
  const { t } = useTranslation("report");
  return (
    <BottomSheet
      testID="viewer-block-dialog"
      visible={blocking !== null}
      onClose={onCancel}
      kind="confirm"
      accessibilityLabel={t("block.title")}
      dismissible={!blocking?.busy}
    >
      {blocking ? (
        <BlockDialog
          name={blocking.name}
          busy={blocking.busy}
          error={blocking.error}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      ) : null}
    </BottomSheet>
  );
};
