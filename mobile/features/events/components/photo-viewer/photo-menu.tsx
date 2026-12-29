import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { MenuAction } from "@/components/ui/menu-action";
import type { GalleryPhoto } from "../../lib/event-page";
import { photoMenuRows } from "../../lib/photo-options";

/** Whether More has any actions (Save/Share live on the viewer bar). */
export const photoMenuHasActions = ({
  canDelete,
  onReport,
  onBlock,
}: {
  canDelete: boolean;
  onReport?: unknown;
  onBlock?: unknown;
}): boolean => canDelete || Boolean(onReport) || Boolean(onBlock);

/**
 * Overflow actions for the open photo. Save and Share stay on the viewer bar;
 * someone else's frame can be reported, and its owner blocked. Delete is last. Put it in a
 * `BottomSheet` with `kind="action"`.
 */
export const PhotoMenu = ({
  frame,
  name,
  isOwn,
  canDelete,
  onDelete,
  onReport,
  onBlock,
}: {
  frame: GalleryPhoto | null;
  name: string | null;
  isOwn: boolean;
  canDelete: boolean;
  onDelete: () => void;
  /** Left out for your own frame: you can't report it. */
  onReport?: () => void;
  /** Left out for your own frame, and when its owner is off the roll or already blocked. */
  onBlock?: () => void;
}) => {
  const { t } = useTranslation(["event", "report"]);
  const rows = photoMenuRows(t, frame, { name, isOwn, canDelete, canReport: !!onReport, canBlock: !!onBlock });
  const press = { report: onReport, block: onBlock, delete: onDelete };
  return (
    <View>
      {rows.map(({ option, label, icon, danger }, index) => (
        <MenuAction
          key={option}
          first={index === 0}
          label={label}
          icon={icon}
          danger={danger}
          onPress={() => press[option as keyof typeof press]?.()}
        />
      ))}
    </View>
  );
};
