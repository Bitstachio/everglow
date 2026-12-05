import { Button } from "@/components/ui/button";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

type PromoteOrganizerDialogProps = {
  name: string;
  username: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * Confirm before giving someone organizer powers. The sheet chrome carries the
 * ask and close control; name + @username use the people-list type, not edge print.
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
    <View className="gap-2">
      <Text accessibilityLabel={`${name}, @${username}`} className="font-sans-medium text-name text-text">
        {name}
        <Text className="font-sans text-body text-text-2">{` · @${username}`}</Text>
      </Text>
      <Text className="font-sans text-body text-text-2">{t("role.promoteBody")}</Text>
      <View className="gap-2.5 pt-2.5">
        <Button title={t("role.promoteConfirm")} isLoading={busy} onPress={onConfirm} />
        <Button title={t("common:actions.cancel")} variant="secondary" disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
};
