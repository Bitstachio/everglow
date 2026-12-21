import { Photo, PhotoStatus } from "generated/prisma/client";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { TEST_EVENT_ID } from "./events.fixtures";
import { TEST_NOW, TEST_USER_ID } from "./users.fixtures";

export const TEST_PHOTO_ID = "bbbbbbbb-1111-4222-8333-bbbbbbbbbbbb";
export const TEST_OTHER_PHOTO_ID = "cccccccc-1111-4222-8333-cccccccccccc";
export const TEST_SIGNED_PUT_URL = "https://s3.example.com/signed-put";
export const TEST_SIGNED_GET_URL = "https://s3.example.com/signed-get";
export const TEST_SIGNED_THUMBNAIL_URL = "https://s3.example.com/signed-thumb";
export const TEST_SIGNED_DISPLAY_URL = "https://s3.example.com/signed-display";

/** What the mocked S3 signs for a photo's key: the original or one of its copies. */
export const signedPhotoUrl = (key: string): string =>
  !key.startsWith("derived/")
    ? TEST_SIGNED_GET_URL
    : key.endsWith("/large.jpg")
      ? TEST_SIGNED_DISPLAY_URL
      : TEST_SIGNED_THUMBNAIL_URL;

/** What one DeleteObjects batch holds: each photo original followed by its two renditions. */
export const withPhotoDerivatives = (...keys: string[]): string[] =>
  keys.flatMap((key) =>
    key.startsWith("photos/") ? [key, `derived/${key}/thumb.webp`, `derived/${key}/large.jpg`] : [key],
  );

export const buildPhoto = (overrides: Partial<Photo> = {}): Photo => ({
  id: TEST_PHOTO_ID,
  eventId: TEST_EVENT_ID,
  addedById: TEST_USER_ID,
  s3Key: buildPhotoS3Key(TEST_EVENT_ID, TEST_PHOTO_ID),
  contentType: "image/jpeg",
  sizeBytes: 1024,
  status: PhotoStatus.READY,
  sha256: null,
  foundInS3At: null,
  createdAt: TEST_NOW,
  updatedAt: TEST_NOW,
  ...overrides,
});

export const expectedPhotoResponse = (photo: Photo, url: string) => ({
  id: photo.id,
  eventId: photo.eventId,
  addedById: photo.addedById,
  url,
  thumbnailUrl: TEST_SIGNED_THUMBNAIL_URL,
  displayUrl: TEST_SIGNED_DISPLAY_URL,
  contentType: photo.contentType,
  createdAt: photo.createdAt.toISOString(),
});
