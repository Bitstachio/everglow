import { useAuth } from "@/context/auth-context";
import { useEffect } from "react";
import { useRefreshRollAfterUpload } from "../api/mutations";
import { activateUploadQueues } from "../lib/upload-queue";

/** Restores local upload failures after authentication, independently of an event screen. */
export const UploadQueueProvider = () => {
  const { user } = useAuth();
  const userId = user?.id;
  const refresh = useRefreshRollAfterUpload();
  useEffect(() => {
    if (userId) activateUploadQueues(userId, refresh);
  }, [userId, refresh]);
  return null;
};
