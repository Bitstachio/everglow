import type { NextRequest } from "next/server";
import { imageResponse } from "@/features/images/image-response";
import { openEvidence } from "@/lib/api/evidence";

/** Vercel stops the function after this many seconds. A little longer than the API gets to send the photo. */
export const maxDuration = 60;

/**
 * POST, though it only reads: each view is logged under the moderator's name. A GET could be started by a link, an
 * image tag on another site or a browser that looks ahead. The guard refuses a POST that isn't from our own pages.
 */
export const POST = async (request: NextRequest, { params }: RouteContext<"/reports/[reportId]/evidence">) =>
  imageResponse((await params).reportId, (reportId) => openEvidence(reportId, request.signal));
