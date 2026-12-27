import { EdgePrint } from "@/components/ui/edge-print";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";

/** The username couldn't be checked: says so, and asks again when tapped. */
export const UsernameCheckFailed = ({ onRetry }: { onRetry: () => void }) => {
  const { t } = useTranslation(["onboarding", "common"]);
  return (
    <View className="shrink flex-row flex-wrap gap-x-3 gap-y-1.5">
      <EdgePrint tone="pencil">{t("username.checkFailed")}</EdgePrint>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("common:actions.retry")}
        onPress={onRetry}
        hitSlop={{ top: 15, bottom: 15, left: 6, right: 12 }}
        className="active:opacity-60"
      >
        <EdgePrint tone="text" className="font-mono-semibold underline">
          {t("common:actions.retry")}
        </EdgePrint>
      </Pressable>
    </View>
  );
};
