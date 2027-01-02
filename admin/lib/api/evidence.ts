import "server-only";
import type { PlatformModerationControllerEvidenceData as GetEvidence } from "@/lib/api/generated";
import { type OpenedImage, openImage } from "@/lib/api/images";
import { apiPath } from "@/lib/api/path";

/**
 * The reported photo or cover. Every call is logged as this person looking at it, so call it only when they ask to,
 * and never keep what it returns.
 */
export const openEvidence = (reportId: string, signal: AbortSignal): Promise<OpenedImage> =>
  openImage(apiPath<GetEvidence>({ url: "/api/v2/admin/reports/{reportId}/evidence", path: { reportId } }), signal);
