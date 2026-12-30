import { File } from "expo-file-system";
import type * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import { getErrorMessage } from "@/lib/api/errors";
import { keepScreenOn } from "@/lib/keep-screen-on";
import { pickFromPhotos } from "@/lib/pick-from-photos";
import { useRefreshEventAfterUpload } from "../api/mutations";
import type { EventPhotoFile } from "../api/upload-event-photos";
import {
  queuePendingBytes,
  roomShortfall,
  toUploadItems,
  type PickedFile,
  type RoomShortfall,
} from "../lib/picked-photos";
import {
  addToQueue,
  fitsOfflineQueue,
  getQueue,
  isQueueOnline,
  ownsUploadQueues,
  type UploadItem,
} from "../lib/upload-queue";
import { forgetOpenPick, noteOpenPick, releaseUploadFile, retainUploadFiles } from "../lib/upload-queue-storage";
import type { PhotoResponseDto } from "../types";

// Event photos upload as picked: no crop step and no re-encode, so group
// shots and portraits keep their original aspect ratio. Only avatars and covers
// crop. A selectionLimit of 0 allows as many as the platform's picker does; the
// queue sends them 20 at a time, and the room check bounds a selection.
const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 1,
  allowsMultipleSelection: true,
  selectionLimit: 0,
};

type PhotoContentType = EventPhotoFile["contentType"];

const MIME_TYPES_BY_EXTENSION: Record<string, PhotoContentType> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

const PHOTO_CONTENT_TYPES = new Set<string>(Object.values(MIME_TYPES_BY_EXTENSION));

const isPhotoContentType = (value: string): value is PhotoContentType => PHOTO_CONTENT_TYPES.has(value);

/**
 * The picker's own mimeType when it reports one. Otherwise the file extension,
 * case-insensitively: iOS names camera-roll files `IMG_0001.HEIC`. Anything the
 * API does not list is sent as JPEG.
 */
const photoContentType = (asset: ImagePicker.ImagePickerAsset): PhotoContentType => {
  const extension = asset.uri.split(".").pop()?.toLowerCase() ?? "";
  const reported = asset.mimeType?.toLowerCase() ?? MIME_TYPES_BY_EXTENSION[extension];
  return reported && isPhotoContentType(reported) ? reported : "image/jpeg";
};

/**
 * The file's length on disk, which is what gets uploaded. The picker's
 * fileSize is the fallback; the upload checks the real bytes against it again.
 */
const photoSizeBytes = (asset: ImagePicker.ImagePickerAsset): number => {
  try {
    const size = new File(asset.uri).size;
    if (size > 0) return size;
  } catch {
    // Not a file:// URI the file system can stat.
  }
  return asset.fileSize ?? 0;
};

/** Picked photos that don't all fit, waiting on Send or Pick again. */
type RoomCheck = RoomShortfall & { items: UploadItem[]; leftBytes: number };

type AddPhotosOptions = {
  eventId: string | undefined;
  userId: string | undefined;
  /** Storage the event has left; null without a limit. */
  leftBytes: number | null;
  /** The photos the event shows, so what has landed isn't counted as still sending. */
  photos: PhotoResponseDto[];
  showNotice: (message: string) => void;
  /** The photos picked don't all fit: `roomCheck` says what does. */
  onNoRoom: () => void;
  /** Some of the photos can't go, and the queue says why. */
  onNeedsAttention: () => void;
};

/** Picks photos in the system's picker, which needs no access to the library, and puts them in the event's upload queue. */
export const useAddPhotos = ({
  eventId,
  userId,
  leftBytes,
  photos,
  showNotice,
  onNoRoom,
  onNeedsAttention,
}: AddPhotosOptions) => {
  const { t } = useTranslation("event");
  const refreshEvent = useRefreshEventAfterUpload();
  // Until the picked photos are in the queue: iOS first copies each into the
  // app, and downloads those only in iCloud, which takes a while.
  const [preparing, setPreparing] = useState(false);
  const [roomCheck, setRoomCheck] = useState<RoomCheck | null>(null);

  /** Puts the photos in the queue and starts them uploading. */
  const sendToQueue = async (items: UploadItem[]) => {
    if (!eventId || !userId || items.length === 0) return;
    // Offline the picks wait on the phone; past the limit they're not copied at all.
    if (!isQueueOnline() && !fitsOfflineQueue(items)) {
      showNotice(t("queue.full"));
      return;
    }
    const retained = await retainUploadFiles(userId, items).finally(keepScreenOn());
    if (!ownsUploadQueues(userId)) {
      retained.forEach((item) => releaseUploadFile(userId, item.uri));
      return;
    }
    addToQueue(eventId, retained, () => refreshEvent(eventId));
    if (items.some((item) => item.status.kind === "rejected" || item.status.kind === "failed")) onNeedsAttention();
  };

  const pickPhotos = async () => {
    if (!eventId || !userId) return;
    setPreparing(true);
    // Android's picker is another app. When Android closes this one to free memory, what was picked never arrives.
    if (Platform.OS === "android") noteOpenPick(userId);
    // Also while iOS copies or downloads what was picked, which it does before answering.
    const result = await pickFromPhotos(PICKER_OPTIONS)
      .finally(() => forgetOpenPick(userId))
      .finally(keepScreenOn());
    if (result.canceled || !result.assets?.length) return;

    const picked: PickedFile[] = result.assets.map((asset) => ({
      uri: asset.uri,
      contentType: photoContentType(asset),
      sizeBytes: photoSizeBytes(asset),
      fileName: asset.fileName ?? null,
      isVideo: asset.type === "video",
    }));
    const items = toUploadItems(picked, (index) => t("queue.fallbackName", { number: index + 1 }));

    // The queue as it is now that the picker has closed: photos still sending
    // take room the roll's numbers don't show yet.
    const roomLeft =
      leftBytes === null ? null : Math.max(0, leftBytes - queuePendingBytes(getQueue(eventId).items, photos));
    const shortfall = roomShortfall(items, roomLeft);
    if (shortfall && roomLeft !== null) {
      setRoomCheck({ ...shortfall, items, leftBytes: roomLeft });
      onNoRoom();
      return;
    }
    await sendToQueue(items);
  };

  /** The smallest that fit go; the rest are dropped, and anything rejected still says why. */
  const sendWhatFits = () => {
    if (!roomCheck) return;
    const fits = new Set(roomCheck.fits.map((item) => item.key));
    void sendToQueue(roomCheck.items.filter((item) => fits.has(item.key) || item.status.kind === "rejected")).catch(
      (error) => showNotice(getErrorMessage(error, t("result.localStorage"))),
    );
    setRoomCheck(null);
  };

  return {
    preparing,
    roomCheck,
    pick: () =>
      void pickPhotos()
        .catch((error) => showNotice(getErrorMessage(error, t("result.localStorage"))))
        .then(() => setPreparing(false)),
    sendWhatFits,
    dropRoomCheck: () => setRoomCheck(null),
  };
};
