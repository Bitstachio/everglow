import "server-only";
import { ApiError } from "@/lib/api/api-error";
import { apiGetFile } from "@/lib/api/client";
import type { PlatformModerationControllerEvidenceData as GetEvidence } from "@/lib/api/generated";
import { apiPath } from "@/lib/api/path";

/** What Everglow stores photos and covers as. Anything else is not a picture, and must not open as a page of ours. */
const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

/** Long enough for a full-size photo on a slow line. */
const TIMEOUT_MS = 55_000;

/**
 * The reported photo or cover, still arriving. Every call is logged as this person looking at it, so call it only when
 * they ask to, and never keep what it returns. `signal` stops it when they no longer wait.
 */
export const openEvidence = async (reportId: string, signal: AbortSignal) => {
  const response = await apiGetFile(
    apiPath<GetEvidence>({ url: "/api/v2/admin/reports/{reportId}/evidence", path: { reportId } }),
    AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
  );

  const type = response.headers.get("content-type")?.split(";")[0]!.trim().toLowerCase() ?? "";
  if (!imageTypes.has(type) || !response.body) {
    await response.body?.cancel();
    throw new ApiError({ code: "UNEXPECTED_RESPONSE", status: response.status });
  }
  return { type, body: response.body };
};
