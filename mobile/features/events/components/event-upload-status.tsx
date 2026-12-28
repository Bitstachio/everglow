import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { uploadsNeedAttention, type UploadSummary } from "../lib/upload-queue-view";
import type { FooterAction } from "./event-footer";
import { UploadStatusLine } from "./upload-status-line";

type EventUploadStatusProps = {
  queue: UploadSummary;
  /** No network: what waits, or didn't take, says so. */
  offline: boolean;
  /** An organizer ended the event, and its photos are still there. */
  ended: boolean;
  /** How far above the foot of the page it sits. */
  bottom: number;
  onOpen: () => void;
};

/** One line over the shutter while the event's upload queue has something to say. */
export const EventUploadStatus = ({ queue, offline, ended, bottom, onOpen }: EventUploadStatusProps) => {
  const { t } = useTranslation("event");
  const needsAttention = uploadsNeedAttention(queue);

  const line = (() => {
    const open: FooterAction = {
      title: t("queue.line.open"),
      accessibilityLabel: t(needsAttention ? "queue.line.openFailedLabel" : "queue.line.openLabel"),
      onPress: onOpen,
    };
    if (queue.inFlight > 0 && offline) {
      // Picked without a connection: they wait in the queue and go once it's back.
      return { text: t("queue.line.waitingOffline", { count: queue.inFlight }), action: open };
    }
    if (queue.inFlight > 0) {
      // Files that didn't take aren't uploading: they count in their own line once these finish.
      const total = queue.inFlight + queue.uploaded;
      return {
        text: t("queue.line.uploading", { current: Math.min(queue.uploaded + 1, total), total }),
        action: open,
      };
    }
    if (queue.retryable > 0) {
      return {
        text:
          offline && queue.lostConnection === queue.retryable
            ? t("queue.line.offline", { count: queue.retryable })
            : t("queue.line.didntTake", { count: queue.retryable }),
        action: open,
      };
    }
    if (queue.noRoom > 0) return { text: t("queue.line.noRoom", { count: queue.noRoom }), action: open };
    if (queue.closed > 0) {
      return { text: t(ended ? "queue.line.ended" : "queue.line.closed", { count: queue.closed }), action: open };
    }
    if (queue.rejected > 0) return { text: t("queue.line.cantAdd", { count: queue.rejected }), action: open };
    return null;
  })();

  if (!line) return null;
  return (
    <View className="absolute left-0 right-0" style={{ bottom }}>
      <UploadStatusLine text={line.text} action={line.action} needsAttention={needsAttention} />
    </View>
  );
};
