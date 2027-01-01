import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { RefreshControl } from "@/components/ui/refresh-control";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { Spinner } from "@/components/ui/spinner";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";
import { ReportRow } from "../components/report-row";
import { useReportsScreen } from "../hooks/use-reports-screen";

const toRow = ({
  key,
  title,
  edge,
  photo,
  person,
  blurred,
  onPress,
}: ReturnType<typeof useReportsScreen>["rows"][0]) => (
  <ReportRow key={key} title={title} edge={edge} photo={photo} person={person} blurred={blurred} onPress={onPress} />
);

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
          <RefreshControl testID="reports-refresh" refreshing={screen.refreshing} onRefresh={screen.onRefresh} />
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
            onRetry={screen.loadFailure.refused ? undefined : screen.onRefresh}
            retrying={screen.retryingLoad}
          />
        ) : (
          <>
            <Display dim={t("check.titleDim")}>
              {screen.toCheck ? t("check.title", { count: screen.toCheck }) : t("check.empty")}
            </Display>
            {screen.rows.length ? <View className="mt-14">{screen.rows.map(toRow)}</View> : null}
            {screen.withEverglow.length ? (
              <View className={screen.rows.length ? "mt-9" : "mt-14"}>
                <EdgePrint accessibilityRole="header" className="border-b border-line pb-2.5">
                  {t("check.withEverglow")}
                </EdgePrint>
                {screen.withEverglow.map(toRow)}
              </View>
            ) : null}
            {screen.done > 0 ? <EdgePrint className="mt-9">{t("check.done", { count: screen.done })}</EdgePrint> : null}
          </>
        )}
      </ScrollView>
      <FilmGrain />
    </SafeAreaView>
  );
};

export default ReportsScreen;
