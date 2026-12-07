import { Button } from "@/components/ui/button";
import { CrossedStrip } from "@/components/ui/crossed-strip";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

type CantConnectScreenProps = {
  /** Repeats the step that couldn't reach Everglow. */
  onRetry: () => void;
  isRetrying: boolean;
};

/**
 * 01.7 Can't connect: no network, or the API is down. Nothing is lost; Try
 * again repeats the last step. A strip of unexposed frames is crossed out.
 */
export const CantConnectScreen = ({ onRetry, isRetrying }: CantConnectScreenProps) => {
  const { t } = useTranslation(["start", "common"]);

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <View className="flex-1 gap-28 pt-28">
        <View className="gap-3 px-5">
          <EdgePrint>{t("connection.edge")}</EdgePrint>
          <Display dim={t("connection.titleDim")}>{t("connection.title")}</Display>
          <Text className="font-sans text-body text-text-2">{t("connection.body")}</Text>
        </View>
        <CrossedStrip />
      </View>
      <View className="px-5 pb-2">
        <Button title={t("common:actions.retry")} onPress={onRetry} isLoading={isRetrying} />
      </View>
      <FilmGrain />
    </SafeAreaView>
  );
};
