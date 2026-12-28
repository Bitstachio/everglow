import "server-only";
import { apiSend } from "@/lib/api/client";
import type { PlatformModerationControllerDeleteUserData as DeleteUser } from "@/lib/api/generated";
import { apiPath } from "@/lib/api/path";

export type PhotoChoice = DeleteUser["query"]["photos"];

/** Deletes an account for good, as its owner can in the app. Doing it again while it is being deleted changes nothing. */
export const deleteAccount = (userId: string, photos: PhotoChoice): Promise<void> =>
  apiSend({
    method: "DELETE",
    path: apiPath<DeleteUser>({ url: "/api/v2/admin/users/{userId}", path: { userId }, query: { photos } }),
  });
