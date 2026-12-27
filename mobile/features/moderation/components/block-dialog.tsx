import { Button } from "@/components/ui/button";
import { firstName } from "@/features/events/lib/event-page";
import { DialogCard } from "@/components/ui/dialog-card";
import { useTranslation } from "react-i18next";
import { Text } from "react-native";

type BlockDialogProps = {
  /** Their full name, as the roll call shows it. */
  name: string;
  /** Who organizes the event this opens in: an organizer still sees everyone's photos there. */
  youOrganize: boolean;
  theyOrganize: boolean;
  /** The event is closed or suspended: nobody sees photos there, organizers included. */
  photosGone: boolean;
  busy: boolean;
  /** Why the last attempt failed, so Block can be tried again. */
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
};

const titleKey = ({
  youOrganize,
  theyOrganize,
  photosGone,
}: Pick<BlockDialogProps, "youOrganize" | "theyOrganize" | "photosGone">) => {
  if (photosGone) return "block.title";
  if (youOrganize) return theyOrganize ? "block.titleBothOrganize" : "block.titleYouOrganize";
  return theyOrganize ? "block.titleTheyOrganize" : "block.title";
};

/**
 * Block someone. Silent and both ways, except that an organizer still sees the
 * other's photos in their own event. Put it in a `BottomSheet` with `kind="confirm"`.
 */
export const BlockDialog = ({
  name,
  youOrganize,
  theyOrganize,
  photosGone,
  busy,
  error,
  onConfirm,
  onCancel,
}: BlockDialogProps) => {
  const { t } = useTranslation(["report", "common"]);
  const first = firstName(name) || name;
  return (
    <DialogCard
      edge={t("block.edge", { name })}
      title={t(titleKey({ youOrganize, theyOrganize, photosGone }))}
      body={t("block.body")}
      actions={
        <>
          {error ? (
            <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
              {error}
            </Text>
          ) : null}
          <Button title={t("block.confirm", { name: first })} variant="danger" isLoading={busy} onPress={onConfirm} />
          <Button title={t("common:actions.cancel")} variant="secondary" disabled={busy} onPress={onCancel} />
        </>
      }
    />
  );
};
