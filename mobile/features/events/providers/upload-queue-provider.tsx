import { useAuth } from "@/context/auth-context";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useRefreshEventAfterUpload } from "../api/mutations";
import { activateUploadQueues, onPhotosDropped } from "../lib/upload-queue";
import { takeCutOffPick } from "../lib/upload-queue-storage";

/**
 * Restores local upload failures after authentication, independently of an
 * event screen, and says so when an event stops taking someone's photos: they
 * may be anywhere in the app, or no longer able to open that event. Also says
 * so when the app was closed while they were picking photos.
 */
export const UploadQueueProvider = () => {
  const { t } = useTranslation("event");
  const { user } = useAuth();
  const userId = user?.id;
  const refresh = useRefreshEventAfterUpload();
  useEffect(() => {
    if (userId) activateUploadQueues(userId, refresh);
  }, [userId, refresh]);
  useEffect(() => {
    if (userId && takeCutOffPick(userId)) Alert.alert(t("queue.cutOff.title"), t("queue.cutOff.body"));
  }, [userId, t]);
  useEffect(
    () => onPhotosDropped(({ count }) => Alert.alert(t("queue.dropped.title"), t("queue.dropped.body", { count }))),
    [t],
  );
  return null;
};
