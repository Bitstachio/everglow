import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { TopBar } from "@/components/ui/top-bar";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

type CantConnectScreenProps = {
  /** Repeats the step that couldn't reach Everglow. */
  onRetry: () => void;
  isRetrying: boolean;
};

/**
 * Can't connect: no network, or the API is down. Nothing is lost; Try again
 * repeats the last step.
 */
export const CantConnectScreen = ({ onRetry, isRetrying }: CantConnectScreenProps) => {
  const { t } = useTranslation(["start", "common"]);

  return (
    <SafeAreaView className="flex-1 bg-ground">
      {/* Laid out as ScreenState's failed load, with an empty top bar since there's nowhere to go back to. */}
      <TopBar />
      <View className="flex-1 justify-center pb-20">
        <View className="gap-3 px-5">
          <EdgePrint>{t("connection.edge")}</EdgePrint>
          <Display dim={t("connection.titleDim")}>{t("connection.title")}</Display>
          <Text accessibilityRole="alert" className="font-sans text-body text-text-2">
            {t("connection.body")}
          </Text>
        </View>
      </View>
      <View className="px-5 pb-footer">
        <Button title={t("common:actions.retry")} onPress={onRetry} isLoading={isRetrying} />
      </View>
      <FilmGrain />
    </SafeAreaView>
  );
};
