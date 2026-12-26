import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { Spinner } from "@/components/ui/spinner";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { colorTokens } from "@/theme/tokens";
import { useTranslation } from "react-i18next";
import { RefreshControl, ScrollView, View } from "react-native";
import { ReportRow } from "../components/report-row";
import { useReportsScreen } from "../hooks/use-reports-screen";

/** 10.8 To check: the reports on a roll, for its organizers. */
const ReportsScreen = () => {
  const { t } = useTranslation(["report", "common"]);
  const screen = useReportsScreen();

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <TopBar
        title={screen.title}
        left={<BackButton accessibilityLabel={t("common:actions.back")} onPress={screen.onBack} />}
      />
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-5 pb-8 pt-4"
        refreshControl={
          <RefreshControl
            refreshing={screen.refreshing}
            onRefresh={screen.onRefresh}
            tintColor={colorTokens.text}
            colors={[colorTokens.text]}
            progressBackgroundColor={colorTokens.sheet}
          />
        }
      >
        {screen.isLoading ? (
          <Spinner label={t("common:actions.loading")} />
        ) : screen.loadFailure ? (
          <ScreenState
            inline
            state="error"
            message={screen.loadFailure.message}
            offline={screen.loadFailure.offline}
            onRetry={screen.onRefresh}
            retrying={screen.refreshing}
          />
        ) : (
          <>
            <Display dim={t("check.titleDim")}>
              {screen.toCheck ? t("check.title", { count: screen.toCheck }) : t("check.empty")}
            </Display>
            <View className="mt-14">
              {screen.rows.map((row) => (
                <ReportRow
                  key={row.key}
                  title={row.title}
                  edge={row.edge}
                  photo={row.photo}
                  person={row.person}
                  blurred={row.blurred}
                  onPress={row.onPress}
                />
              ))}
            </View>
            {screen.done > 0 ? <EdgePrint className="mt-9">{t("check.done", { count: screen.done })}</EdgePrint> : null}
          </>
        )}
      </ScrollView>
      <FilmGrain />
    </SafeAreaView>
  );
};

export default ReportsScreen;
