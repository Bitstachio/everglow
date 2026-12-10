import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { ArrowClockwise, Trash } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { FlatList, View } from "react-native";
import { UploadRow } from "../components/upload-row";
import { useUploadsScreen } from "../hooks/use-uploads-screen";
import type { UploadItem } from "../lib/upload-queue";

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

  const status = (item: UploadItem): string => {
    const { status: s } = item;
    switch (s.kind) {
      case "uploaded":
        return t("queue.row.uploaded");
      case "inEvent":
        return t("queue.row.inEvent");
      case "sending":
        return t(item.sizeBytes > 0 && s.bytesSent >= item.sizeBytes ? "queue.row.finishing" : "queue.row.uploading");
      case "waiting":
        return t(screen.offline ? "queue.row.waitingOffline" : "queue.row.waiting");
      case "failed":
        return t(
          s.reason === "connection"
            ? "queue.row.offline"
            : s.reason === "missing"
              ? "queue.row.missing"
              : s.reason === "cantAdd"
                ? "queue.row.cantAdd"
                : s.reason === "interrupted"
                  ? "queue.row.interrupted"
                  : s.reason === "noRoom"
                    ? "queue.row.noRoom"
                    : s.reason === "closed"
                      ? "queue.row.closed"
                      : "queue.row.refused",
        );
      case "rejected":
        return t(s.reason === "video" ? "queue.row.video" : "queue.row.tooLarge");
    }
  };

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
          <Display className="mb-6" dim={dim}>
            {title}
          </Display>
        }
        renderItem={({ item }) => {
          const text = status(item);
          const rowStatus = item.status;
          const rejected = rowStatus.kind === "rejected";
          const failed = rowStatus.kind === "failed";
          const retryable = failed && ["connection", "refused", "interrupted"].includes(rowStatus.reason);
          return (
            <UploadRow
              uri={item.uri}
              cacheKey={item.cacheKey}
              fallback={item.fallback}
              mayBeLate={item.mayBeLate}
              status={text}
              accessibilityLabel={`${item.name}, ${text}`}
              done={rowStatus.kind === "uploaded" || rowStatus.kind === "inEvent"}
              progress={item.progress}
              actions={
                failed || rejected
                  ? [
                      ...(retryable
                        ? [
                            {
                              icon: ArrowClockwise,
                              accessibilityLabel: t("queue.row.retryLabel", { name: item.name }),
                              onPress: () => screen.onRetryOne(item.key),
                            },
                          ]
                        : []),
                      {
                        icon: Trash,
                        accessibilityLabel: t("queue.row.removeLabel", { name: item.name }),
                        onPress: () => screen.onRemove(item.key),
                      },
                    ]
                  : undefined
              }
            />
          );
        }}
      />

      {summary.inFlight > 0 || summary.retryable > 0 ? (
        <View className="flex-row items-center px-3 pb-2">
          {summary.inFlight > 0 ? (
            <Button variant="ghost" fullWidth={false} title={t("queue.cancelRest")} onPress={screen.onCancelRest} />
          ) : (
            <Button variant="ghost" fullWidth={false} title={t("queue.retry")} onPress={screen.onRetry} />
          )}
        </View>
      ) : null}
      <FilmGrain />
    </SafeAreaView>
  );
};

export default UploadsScreen;
