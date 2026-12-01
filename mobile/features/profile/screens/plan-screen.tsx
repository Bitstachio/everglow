import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { FilmGrain } from "@/components/ui/film-grain";
import { IndexRow } from "@/components/ui/index-row";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { Spinner } from "@/components/ui/spinner";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import { usePlanScreen } from "../hooks/use-plan-screen";

/** Account plan usage and free-plan restrictions. Opened from the Plan row on You. */
const PlanScreen = () => {
  const { t } = useTranslation(["you", "common"]);
  const { isLoading, isError, title, usage, rows, onRetry, onBack } = usePlanScreen();

  return (
    <SafeAreaView testID="plan" className="flex-1 bg-ground">
      <TopBar
        title={t("plan.title")}
        left={<BackButton accessibilityLabel={t("common:actions.back")} onPress={onBack} />}
      />
      <ScrollView className="flex-1" contentContainerClassName="px-5 pb-8 pt-4">
        {isLoading ? (
          <View className="items-start pt-6">
            <Spinner label={t("plan.usageLoading")} />
          </View>
        ) : isError ? (
          <View className="items-start gap-2 pt-6">
            <Text className="font-sans text-body text-text-2">{t("plan.loadFailed")}</Text>
            <Button title={t("plan.retry")} variant="ghost" fullWidth={false} className="-ml-2" onPress={onRetry} />
          </View>
        ) : (
          <>
            <Display dim={usage?.dim}>{usage ? usage.lead : title}</Display>
            <Text className="mt-8 font-sans text-label uppercase tracking-wide text-text-2">
              {t("plan.limitsEdge")}
            </Text>
            <View className="mt-2">
              {rows.map((row, index) => (
                <IndexRow key={row.id} first={index === 0} label={row.label} value={row.value} />
              ))}
            </View>
            <Text className="mt-10 font-sans text-body text-text-2">{t("plan.comingSoon")}</Text>
          </>
        )}
      </ScrollView>
      <FilmGrain />
    </SafeAreaView>
  );
};

export default PlanScreen;
