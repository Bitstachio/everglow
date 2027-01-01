"use server";

import { z } from "zod";
import type { Refusal } from "@/components/ui/confirm-dialog";
import { runChange } from "@/features/changes/run-change";
import { answerForClosed } from "@/features/reports/closed-already";
import { ApiError } from "@/lib/api/api-error";
import {
  zReportHoldReason,
  zReportStatus,
  zShownAuthorityReportDto,
  zShownBeforeDismissalDto,
  zShownHoldDto,
} from "@/lib/api/generated/zod.gen";
import { recordAuthorityReport, releaseHold, resolveReport, setHold } from "@/lib/api/reports";

const verdictSchema = z.union([
  z.object({ reportId: z.uuid(), action: z.enum(["REMOVE_PHOTO", "UPHOLD"]) }),
  z.object({
    reportId: z.uuid(),
    action: z.literal("DISMISS"),
    shown: zShownBeforeDismissalDto,
  }),
  z.object({ reportId: z.uuid(), action: z.literal("REMOVE_MEMBER"), photos: z.enum(["KEEP", "DELETE"]) }),
]);

/** The API doesn't say which of the two it was. */
const MORE_THAN_SHOWN: Refusal = {
  message:
    "Nothing was closed. Since you opened the page, someone reported this again, or more photos would be deleted now. Reload, look for a new report under “Other Open Reports in This Event”, or on the same profile picture in another event, then decide again.",
  next: "reload",
};

export const decideReport = async (input: z.infer<typeof verdictSchema>): Promise<Refusal | null> =>
  runChange(verdictSchema, input, async ({ reportId, ...verdict }) => {
    try {
      await resolveReport(reportId, verdict);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const { code } = error;
      if (code === "CHANGED_SINCE_SHOWN" && verdict.action === "DISMISS" && !error.getLastChange())
        return MORE_THAN_SHOWN;
      if (code !== "REPORT_ALREADY_RESOLVED") throw error;
      return answerForClosed(reportId, verdict, error);
    }
  });

const holdSchema = z.object({
  reportId: z.uuid(),
  until: z.iso.datetime(),
  reason: zReportHoldReason,
  shown: zShownHoldDto,
});

export const holdReport = async (input: z.infer<typeof holdSchema>): Promise<Refusal | null> =>
  runChange(holdSchema, input, ({ reportId, ...hold }) => setHold(reportId, hold));

const releaseSchema = z.object({
  reportId: z.uuid(),
  shown: z.object({
    status: zReportStatus,
    holdUntil: z.iso.datetime(),
    holdReason: zReportHoldReason,
    authorityReportedAt: z.iso.datetime().nullable(),
  }),
});

export const releaseReport = async (input: z.infer<typeof releaseSchema>): Promise<Refusal | null> =>
  runChange(releaseSchema, input, ({ reportId, shown }) => releaseHold(reportId, shown));

const authoritySchema = z.object({
  reportId: z.uuid(),
  reference: z.string().trim().min(1).max(100),
  submittedAt: z.iso.datetime(),
  shown: zShownAuthorityReportDto,
});

export const recordReferral = async (input: z.infer<typeof authoritySchema>): Promise<Refusal | null> =>
  runChange(authoritySchema, input, ({ reportId, ...body }) => recordAuthorityReport(reportId, body));
