import { z } from "zod";
import { formatIssueKey, readIssueKey } from "@/features/work/issue-key";
import { cleanTitle, isVisible, MAX_TITLE } from "@/features/work/title";
import { WorkError } from "@/features/work/work-error";

/** Postgres can't store the character with code 0, and nobody types it. */
export const storable = (value: string) => !value.includes("\0");

export const titleSchema = z
  .string()
  .transform(cleanTitle)
  .pipe(z.string().max(MAX_TITLE).refine(storable).refine(isVisible));

/** Kept exactly as written, spaces and all: in Markdown they can mean something. */
export const markdownSchema = z.string().max(50_000).refine(storable);

export const commentBodySchema = z.string().max(20_000).refine(storable).refine(isVisible);

/** An issue key someone chose, written the usual way so that "ev-412" and "EV-412" are the same. */
export const issueKeySchema = z.string().transform((text, context) => {
  const number = readIssueKey(text);
  if (number !== null) return formatIssueKey(number);
  context.addIssue("Not an issue key");
  return z.NEVER;
});

/** Checks what a form or an agent sent. A refusal names the fields, never what was in them. */
export const parseInput = <T extends z.ZodType>(schema: T, input: unknown): z.output<T> => {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  // An unknown field is reported on its parent, so its own name comes from the issue.
  const fields = result.error.issues.flatMap((issue) =>
    issue.code === "unrecognized_keys" ? issue.keys : String(issue.path[0] ?? "input"),
  );
  throw new WorkError("INVALID_INPUT", { fields: [...new Set(fields)] });
};
