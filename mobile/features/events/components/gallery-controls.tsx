import { Pressable, View } from "react-native";
import { CloseButton } from "@/components/ui/top-bar";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { DialogCard } from "@/components/ui/dialog-card";
import { Spinner } from "@/components/ui/spinner";
import { MaxTextScale } from "@/constants/text-scale";

/** In-flow feedback inside the footer, never a strip floating over the photos. */
export const GalleryProgress = ({ label, onStop }: { label: string; onStop?: () => void }) => {
  const { t } = useTranslation(["event", "common"]);
  return (
    <View className="min-h-12 flex-row items-center justify-center gap-3 px-5 py-3">
      <Spinner label={label} />
      <EdgePrint tone="text" className="flex-shrink">
        {label}
      </EdgePrint>
      {onStop ? (
        <Button
          title={t("gallery.stop")}
          accessibilityLabel={t("gallery.stopLabel")}
          variant="ghost"
          fullWidth={false}
          onPress={onStop}
        />
      ) : null}
    </View>
  );
};

/** What the last save of several frames didn't save: try those again, or let them go. */
export const GalleryUnsaved = ({
  count,
  onRetry,
  onDismiss,
}: {
  count: number;
  onRetry: () => void;
  onDismiss: () => void;
}) => {
  const { t } = useTranslation(["event", "common"]);
  return (
    <View className="min-h-12 flex-row items-center justify-center gap-3 px-5">
      <Button
        title={t("gallery.retrySave", { count })}
        variant="ghost"
        fullWidth={false}
        maxFontSizeMultiplier={MaxTextScale.bar}
        onPress={onRetry}
      />
      <CloseButton accessibilityLabel={t("gallery.dismissUnsaved")} onPress={onDismiss} />
    </View>
  );
};

export const GallerySelectionBar = ({
  count,
  deleteCount,
  busy,
  onSave,
  onShare,
  onDelete,
}: {
  count: number;
  deleteCount: number;
  busy: boolean;
  onSave: () => void;
  onShare: () => void;
  onDelete: () => void;
}) => {
  const { t } = useTranslation(["event", "common"]);
  return (
    <View className="flex-row items-center justify-around border-t border-line bg-ground px-3 py-3">
      <Button
        title={t("gallery.saveCount", { count })}
        variant="ghost"
        fullWidth={false}
        maxFontSizeMultiplier={MaxTextScale.bar}
        disabled={busy || !count}
        onPress={onSave}
      />
      <Button
        title={t("gallery.share")}
        variant="ghost"
        fullWidth={false}
        maxFontSizeMultiplier={MaxTextScale.bar}
        disabled={busy || !count}
        onPress={onShare}
      />
      <Button
        title={t("gallery.deleteCount", { count: deleteCount })}
        variant="ghost"
        fullWidth={false}
        maxFontSizeMultiplier={MaxTextScale.bar}
        disabled={busy || !deleteCount}
        onPress={onDelete}
      />
    </View>
  );
};

/**
 * Confirm saving event photos. Put it in a `BottomSheet` with `kind="confirm"`.
 */
export const SaveEventDialog = ({
  count,
  ownCount,
  includeMine,
  onToggle,
  onCancel,
  onSave,
}: {
  count: number;
  ownCount: number;
  includeMine: boolean;
  onToggle: () => void;
  onCancel: () => void;
  onSave: () => void;
}) => {
  const { t } = useTranslation(["event", "common"]);
  return (
    <DialogCard
      edge={t("gallery.saveEvent")}
      title={t("gallery.saveTitle", { count })}
      body={t("gallery.saveBody", { count })}
      actions={
        <>
          <Button title={t("gallery.saveCount", { count })} disabled={!count} onPress={onSave} />
          <Button title={t("common:actions.cancel")} variant="secondary" onPress={onCancel} />
        </>
      }
    >
      {ownCount > 0 ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: includeMine }}
          accessibilityLabel={t("gallery.includeMine", { count: ownCount })}
          onPress={onToggle}
          className="min-h-12 flex-row items-center gap-3 py-3 active:opacity-60"
        >
          <View className="h-6 w-6 items-center justify-center border border-text">
            <EdgePrint>{includeMine ? "✓" : ""}</EdgePrint>
          </View>
          <EdgePrint tone="text" className="flex-1">
            {t("gallery.includeMine", { count: ownCount })}
          </EdgePrint>
        </Pressable>
      ) : null}
    </DialogCard>
  );
};
