import "server-only";
import { refresh } from "next/cache";
import type { z } from "zod";
import type { Refusal } from "@/components/ui/confirm-dialog";
import { describeRefusal, isShutOut } from "@/features/changes/refusals";
import { ApiError } from "@/lib/api/api-error";

/**
 * What every server action does. Anyone can call one with anything: a browser sends the values. So this checks their
 * shape, and the API decides whether this person may do it. The guard has already refused a request from another site
 * or without a session.
 */
export const runChange = async <T>(
  schema: z.ZodType<T>,
  input: unknown,
  change: (values: T) => Promise<Refusal | null | void>,
  /** When the page goes with what it is about: showing it again would only say that it can't be found. */
  { isPageGone = false } = {},
): Promise<Refusal | null> => {
  const values = schema.safeParse(input);
  if (!values.success) return describeRefusal({ code: "INVALID", status: 400 });

  try {
    const refusal = await change(values.data);
    if (refusal) return refusal;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const refusal = describeRefusal(error);
    // A refusal is an everyday answer. An outage belongs in the log: the message has a code and a status only.
    if (error.status === null || error.status >= 500) console.error(error.message);
    // They may no longer see this page either, so it goes away now, not at their next click.
    if (isShutOut(error)) refresh();
    return refusal;
  }
  // Shows the page as it is now, together with the answer.
  if (!isPageGone) refresh();
  return null;
};
