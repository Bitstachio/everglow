import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { useTranslation } from "react-i18next";
import { FlatList, View } from "react-native";
import { UploadQueueRow } from "../components/upload-queue-row";
import { useUploadsScreen } from "../hooks/use-uploads-screen";

/** Upload queue: per-file progress, attention items, retry, and cancel. */
const UploadsScreen = () => {
  const { t } = useTranslation(["event", "common"]);
  const screen = useUploadsScreen();
  const { summary, entries } = screen;

  // Show only non-zero counts while uploading or needing attention, and state the outcome directly once done.
  const attention = summary.retryable + summary.rejected + summary.noRoom + summary.closed;
  const [title, dim]: [string, string | undefined] =
    summary.inFlight > 0 && attention > 0
      ? [t("queue.headInFlight", { count: summary.inFlight }), t("queue.headAttention", { count: attention })]
      : summary.inFlight > 0
        ? [t("queue.headInFlightOnly", { count: summary.inFlight }), undefined]
        : attention > 0
          ? [t("queue.headAttention", { count: attention }), undefined]
          : summary.uploaded > 0
            ? [t("queue.headUploaded", { count: summary.uploaded }), undefined]
            : summary.inEvent > 0
              ? [t("queue.inEvent", { count: summary.inEvent }), undefined]
              : [t("queue.emptyTitle"), t("queue.emptyDim")];

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <TopBar
        title={screen.title}
        left={<BackButton accessibilityLabel={t("common:actions.back")} onPress={screen.onBack} />}
      />
      {/* A queue can hold hundreds of picks: only the rows on screen mount and decode. */}
      <FlatList
        data={entries}
        keyExtractor={(item) => item.key}
        accessibilityLabel={t("queue.rows")}
        className="flex-1"
        contentContainerClassName="px-5 pb-8 pt-4"
        ListHeaderComponent={
          <View className="mb-6">
            <Display dim={dim}>{title}</Display>
          </View>
        }
        renderItem={({ item }) => (
          <UploadQueueRow
            eventId={screen.eventId}
            entry={item}
            offline={screen.offline}
            ended={screen.ended}
            onRetry={screen.onRetryOne}
            onRemove={screen.onRemove}
          />
        )}
      />

      {summary.inFlight > 0 ? (
        // A small text button: it cancels without asking.
        <View className="px-3 pb-footer">
          <Button variant="ghost" fullWidth={false} title={t("queue.cancelRest")} onPress={screen.onCancelRest} />
        </View>
      ) : summary.retryable > 0 ? (
        <View className="px-5 pb-footer pt-3">
          <Button title={t("queue.retry")} onPress={screen.onRetry} />
        </View>
      ) : null}
      <FilmGrain />
    </SafeAreaView>
  );
};

export default UploadsScreen;
