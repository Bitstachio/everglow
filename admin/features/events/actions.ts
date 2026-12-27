"use server";

import { z } from "zod";
import type { Refusal } from "@/components/ui/confirm-dialog";
import { runChange } from "@/features/changes/run-change";
import { SUSPENSION_DELETES } from "@/features/changes/refusals";
import { titleProblem } from "@/features/events/event-title";
import { ApiError } from "@/lib/api/api-error";
import * as edits from "@/lib/api/event-edits";
import { zShownBeforeSuspensionDto, zShownEventStateDto, zShownReviewDto } from "@/lib/api/generated/zod.gen";
import * as api from "@/lib/api/suspensions";

const schema = z.object({ eventId: z.uuid() });
type Input = z.infer<typeof schema>;

const suspendSchema = schema.extend({ shown: zShownBeforeSuspensionDto });

export const suspendEvent = async (input: z.infer<typeof suspendSchema>): Promise<Refusal | null> =>
  runChange(suspendSchema, input, ({ eventId, shown }) => api.suspendEvent(eventId, shown.loss));

/** From a report, whose page can't say what a suspension would delete. The event's own page can. */
export const suspendReportedEvent = async (input: Input): Promise<Refusal | null> =>
  runChange(schema, input, async ({ eventId }) => {
    try {
      await api.suspendEvent(eventId);
    } catch (error) {
      const wouldDelete = error instanceof ApiError && error.code === "CHANGED_SINCE_SHOWN";
      throw wouldDelete ? new ApiError({ code: SUSPENSION_DELETES, status: error.status }) : error;
    }
  });

const restoreSchema = schema.extend({ shown: zShownEventStateDto });

export const restoreEvent = async (input: z.infer<typeof restoreSchema>): Promise<Refusal | null> =>
  runChange(restoreSchema, input, ({ eventId, shown }) => api.restoreEvent(eventId, shown));

const reviewSchema = schema.extend({ shown: zShownReviewDto });

export const endReview = async (input: z.infer<typeof reviewSchema>): Promise<Refusal | null> =>
  runChange(reviewSchema, input, ({ eventId, shown }) => api.endReview(eventId, shown));

const titleSchema = schema.extend({
  title: z.string().refine((title) => titleProblem(title, "") === null),
  shown: z.string(),
});

export const editTitle = async (input: z.infer<typeof titleSchema>): Promise<Refusal | null> =>
  runChange(titleSchema, input, ({ eventId, title, shown }) => edits.editTitle(eventId, title, shown));

const coverSchema = schema.extend({ coverVersion: z.string().min(1) });

export const removeCover = async (input: z.infer<typeof coverSchema>): Promise<Refusal | null> =>
  runChange(coverSchema, input, ({ eventId, coverVersion }) => edits.removeCover(eventId, coverVersion));
