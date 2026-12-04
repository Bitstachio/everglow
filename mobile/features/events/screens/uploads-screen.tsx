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

/** 08.3 In the queue, and 08.5 Can't be added. */
const UploadsScreen = () => {
  const { t } = useTranslation(["event", "common"]);
  const screen = useUploadsScreen();
  const { summary, entries } = screen;

  const [title, dim] =
    summary.rejected > 0 && summary.inFlight > 0
      ? [t("queue.uploadingRejected", { count: summary.inFlight }), t("queue.rejected", { count: summary.rejected })]
      : summary.inFlight > 0 || summary.uploaded > 0
        ? [
            t("queue.title"),
            t("queue.progress", { uploaded: summary.uploaded, total: summary.uploaded + summary.inFlight }),
          ]
        : summary.retryable > 0
          ? [t("queue.didntTake", { count: summary.retryable }), t("queue.didntTakeDim")]
          : summary.rejected > 0
            ? [t("queue.rejected", { count: summary.rejected }), undefined]
            : summary.noRoom > 0
              ? [t("room.noneTitle"), undefined]
              : summary.closed > 0
                ? [t("closedSending.title", { count: summary.closed }), t("closedSending.bodyNone")]
                : summary.inEvent > 0
                  ? [t("queue.title"), t("queue.inEvent", { count: summary.inEvent })]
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
            <Button
              variant="ghost"
              fullWidth={false}
              title={t("queue.cancelRest")}
              className="opacity-70"
              onPress={screen.onCancelRest}
            />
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
