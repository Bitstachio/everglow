import "server-only";
import { apiSend } from "@/lib/api/client";
import type {
  AccountPictureControllerRemoveData as RemovePicture,
  AccountPictureControllerViewData as GetPicture,
} from "@/lib/api/generated";
import { type OpenedImage, openImage } from "@/lib/api/images";
import { apiPath } from "@/lib/api/path";

/**
 * The profile picture that the page knew of. Every call is logged as this person looking at it, so call it only when
 * they ask to, and never keep what it returns.
 */
export const openPicture = (userId: string, pictureVersion: string, signal: AbortSignal): Promise<OpenedImage> =>
  openImage(
    apiPath<GetPicture>({ url: "/api/v2/admin/users/{userId}/picture", path: { userId }, query: { pictureVersion } }),
    signal,
  );

/** Deletes the picture that the page knew of, and never one that came after it. */
export const removePicture = (userId: string, pictureVersion: string): Promise<void> =>
  apiSend({
    method: "DELETE",
    path: apiPath<RemovePicture>({
      url: "/api/v2/admin/users/{userId}/picture",
      path: { userId },
      query: { pictureVersion },
    }),
  });
