import "server-only";
import { ApiError } from "@/lib/api/api-error";
import { apiGetFile } from "@/lib/api/client";

/** What Everglow stores photos and covers as. Anything else is not a picture, and must not open as a page of ours. */
const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

/** Long enough for a full-size photo on a slow line. */
const TIMEOUT_MS = 55_000;

export type OpenedImage = { type: string; body: ReadableStream<Uint8Array<ArrayBuffer>> };

/** An image from the API, still arriving. `signal` stops it when they no longer wait for it. */
export const openImage = async (path: string, signal: AbortSignal): Promise<OpenedImage> => {
  const response = await apiGetFile(path, AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]));

  const type = response.headers.get("content-type")?.split(";")[0]!.trim().toLowerCase() ?? "";
  if (!imageTypes.has(type) || !response.body) {
    await response.body?.cancel();
    throw new ApiError({ code: "UNEXPECTED_RESPONSE", status: response.status });
  }
  return { type, body: response.body };
};
