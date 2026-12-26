import { Button } from "@/components/ui/button";
import { DialogCard } from "@/components/ui/dialog-card";
import { useTranslation } from "react-i18next";
import { Text } from "react-native";

type DeleteEventDialogProps = {
  edge: string;
  body: string;
  confirmLabel: string;
  /** Why the API refused, such as open reports or a review; the slip stays so it can be read. */
  error: string | null;
  isDeleting: boolean;
  onConfirm: () => void;
  onKeep: () => void;
};

/** Delete a closed roll for everyone: what goes, then Delete or Keep it. */
export const DeleteEventDialog = ({
  edge,
  body,
  confirmLabel,
  error,
  isDeleting,
  onConfirm,
  onKeep,
}: DeleteEventDialogProps) => {
  const { t } = useTranslation("event");

  return (
    <DialogCard
      edge={edge}
      title={t("settings.deleteEvent.title")}
      body={body}
      actions={
        <>
          {error ? (
            <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
              {error}
            </Text>
          ) : null}
          <Button
            testID="delete-event-confirm"
            title={confirmLabel}
            variant="danger"
            onPress={onConfirm}
            isLoading={isDeleting}
          />
          <Button title={t("settings.deleteEvent.cancel")} variant="secondary" onPress={onKeep} disabled={isDeleting} />
        </>
      }
    />
  );
};
