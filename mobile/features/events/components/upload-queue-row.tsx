import type { PhotoPreview } from "@/components/ui/retrying-photo";
import { ArrowClockwise, Trash } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { useUploadProgress, type UploadItem } from "../lib/upload-queue";
import { UploadRow } from "./upload-row";

type UploadQueueRowProps = {
  eventId: string | undefined;
  /** The file, with what its thumb shows. */
  entry: UploadItem & Omit<PhotoPreview, "uri">;
  /** No network: what waits, or didn't take, says so. */
  offline: boolean;
  /** An organizer ended the event, and its photos are still there. */
  ended: boolean;
  onRetry: (key: string) => void;
  onRemove: (key: string) => void;
};

/** One file of the upload queue. It follows its own progress, so the other rows stay still. */
export const UploadQueueRow = ({ eventId, entry, offline, ended, onRetry, onRemove }: UploadQueueRowProps) => {
  const { t } = useTranslation("event");
  const { status, sizeBytes } = useUploadProgress(eventId, entry);
  const progress =
    status.kind === "sending" ? Math.max(0, Math.min(1, sizeBytes > 0 ? status.bytesSent / sizeBytes : 0)) : undefined;

  const text = (() => {
    switch (status.kind) {
      case "uploaded":
        return t("queue.row.uploaded");
      case "inEvent":
        return t("queue.row.inEvent");
      case "sending":
        return t(sizeBytes > 0 && status.bytesSent >= sizeBytes ? "queue.row.finishing" : "queue.row.uploading");
      case "waiting":
        return t(offline ? "queue.row.waitingOffline" : "queue.row.waiting");
      case "failed":
        return t(
          // Says offline only while the phone is: it may be Everglow or the login that didn't answer.
          status.reason === "connection" && offline
            ? "queue.row.offline"
            : status.reason === "missing"
              ? "queue.row.missing"
              : status.reason === "cantAdd"
                ? "queue.row.cantAdd"
                : status.reason === "interrupted"
                  ? "queue.row.interrupted"
                  : status.reason === "noRoom"
                    ? "queue.row.noRoom"
                    : status.reason === "closed"
                      ? ended
                        ? "queue.row.ended"
                        : "queue.row.closed"
                      : "queue.row.refused",
        );
      case "rejected":
        return t(status.reason === "video" ? "queue.row.video" : "queue.row.tooLarge");
    }
  })();

  const failed = status.kind === "failed";
  const retryable = failed && ["connection", "refused", "interrupted"].includes(status.reason);

  return (
    <UploadRow
      uri={entry.uri}
      cacheKey={entry.cacheKey}
      fallback={entry.fallback}
      mayBeLate={entry.mayBeLate}
      status={text}
      accessibilityLabel={`${entry.name}, ${text}`}
      done={status.kind === "uploaded" || status.kind === "inEvent"}
      progress={progress}
      actions={
        failed || status.kind === "rejected"
          ? [
              ...(retryable
                ? [
                    {
                      icon: ArrowClockwise,
                      accessibilityLabel: t("queue.row.retryLabel", { name: entry.name }),
                      onPress: () => onRetry(entry.key),
                    },
                  ]
                : []),
              {
                icon: Trash,
                accessibilityLabel: t("queue.row.removeLabel", { name: entry.name }),
                onPress: () => onRemove(entry.key),
              },
            ]
          : undefined
      }
    />
  );
};
