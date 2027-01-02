import type { NextRequest } from "next/server";
import { imageResponse } from "@/features/images/image-response";
import { openPicture } from "@/lib/api/account-picture";

/** Vercel stops the function after this many seconds. A little longer than the API gets to send the picture. */
export const maxDuration = 60;

/** POST for the same reason as the evidence on a report: each view is logged under the moderator's name. */
export const POST = async (request: NextRequest, { params }: RouteContext<"/accounts/[accountId]/picture">) =>
  imageResponse((await params).accountId, (accountId) =>
    openPicture(accountId, request.nextUrl.searchParams.get("version") ?? "", request.signal),
  );
