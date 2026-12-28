import "server-only";
import { z } from "zod";
import { answer, refuseWithData } from "@/features/mcp/answers";
import { chooser } from "@/features/mcp/choose";
import { describeFields, describeLink, urlOf } from "@/features/mcp/describe";
import { issueKey } from "@/features/mcp/read-tools";
import type { AddTool } from "@/features/mcp/tool";
import type { Actor } from "@/features/work/access";
import { branchNameOf } from "@/features/work/branch-name";
import { addComment } from "@/features/work/comments";
import { createIssue } from "@/features/work/create-issue";
import { IssuePriority, IssueStatus } from "@/features/work/generated/enums";
import { getIssue } from "@/features/work/get-issue";
import { formatIssueKey, requireIssueNumber } from "@/features/work/issue-key";
import type { IssueDetails } from "@/features/work/issue-shape";
import { updateIssue } from "@/features/work/update-issue";
import { WorkError } from "@/features/work/work-error";

/** Only what the tracker allows too: it checks everything again. Said here so that a model knows before it writes. */
const fields = {
  title: z.string().min(1).max(200).describe("Say what should be done, in a few words"),
  description: z.string().max(50_000).describe("Markdown. @handle mentions a person, EV-12 links an issue"),
  status: z.enum(IssueStatus),
  priority: z.enum(IssuePriority),
  type: z.string(),
  area: z.string(),
  project: z.string().describe('A name, or "none"'),
  assignee: z.string().describe('A handle, "me" for the person you work for, or "none"'),
  labels: z.array(z.string()).max(20),
  parent: z.string().describe('The key of the issue this is a part of, or "none"'),
  blocked_by: z.array(z.string()).max(50).describe("Keys of the issues this one waits for"),
};

const createInput = z.strictObject({
  ...z.object(fields).partial().shape,
  title: fields.title,
  type: fields.type,
  area: fields.area,
  not_duplicate_of: z
    .array(z.string())
    .max(20)
    .optional()
    .describe("Only after this tool listed similar issues: the keys of those that are about something else"),
});

const updateInput = z.strictObject({
  key: issueKey,
  version: z.int().positive().describe("From get_issue. Refused when someone changed the issue after that"),
  ...z.object(fields).partial().shape,
  description: fields.description.optional().describe("Replaces the whole text, so read every part of it first"),
  labels: fields.labels.optional().describe("Replaces them all"),
  blocked_by: fields.blocked_by.optional().describe("Replaces them all"),
});

type Values = Omit<z.output<typeof updateInput>, "key" | "version">;

/** What the tools call "none", the tracker calls null. What wasn't given stays out. */
const toTracker = async (
  actor: Actor,
  { type, area, project, assignee, labels, parent, blocked_by, ...rest }: Values,
) => {
  const choose = await chooser(actor);
  return {
    ...rest,
    ...(type !== undefined && { typeId: choose.type(type) }),
    ...(area !== undefined && { areaId: choose.area(area) }),
    ...(project !== undefined && { projectId: choose.project(project) }),
    ...(assignee !== undefined && { assigneeId: choose.assignee(assignee) }),
    ...(labels !== undefined && { labelIds: labels.map(choose.label) }),
    ...(parent !== undefined && { parentKey: parent.trim().toLowerCase() === "none" ? null : parent }),
    ...(blocked_by !== undefined && { blockedByKeys: blocked_by }),
  };
};

/** Not the title: the agent wrote it or has read it. */
const describeSaved = (issue: IssueDetails) => ({
  ...describeFields(issue),
  version: issue.version,
  url: urlOf(issue.key),
  branch: branchNameOf(issue),
});

const REPEATED =
  "You did exactly this less than an hour ago, so nothing new was made. This is what the first call made.";

/** For an agent that got no answer, the first call's result is the answer. Any other refusal goes on. */
const orFirstResult = async <T>(change: () => Promise<T>, first: (made: Made) => Promise<T>) => {
  try {
    return await change();
  } catch (error) {
    if (error instanceof WorkError && error.code === "ALREADY_DONE" && error.made) return first(error.made);
    throw error;
  }
};
type Made = NonNullable<WorkError["made"]>;

/** The titles are somebody's text, so they come as such. */
const listSimilar = async (actor: Actor, keys: string[]) => {
  const issues = await Promise.all(keys.map((key) => getIssue(actor, key)));
  return refuseWithData({
    notCreated:
      "Open issues with a similar title exist. If one of them is about the same thing, use it: comment on it or update " +
      "it. If none is, call create_issue again with their keys in not_duplicate_of.",
    similar: issues.map(describeLink),
  });
};

/** The key as the tracker writes it, whichever way it was typed. */
const savedKey = (key: string) => formatIssueKey(requireIssueNumber(key));

export const addWriteTools = (addTool: AddTool) => {
  addTool("create_issue", {
    description:
      "Create an issue, or a sub-issue when given a parent. Search first. When open issues have a similar title, nothing " +
      "is created and they are listed, so that you can decide.",
    input: createInput,
    run: async (actor, { title, type, area, not_duplicate_of: notDuplicateOf = [], ...values }) => {
      const { typeId = "", areaId = "", ...rest } = await toTracker(actor, { type, area, ...values });
      const options = { notDuplicateOf: notDuplicateOf.map((key) => key.trim().toUpperCase()) };
      try {
        return await orFirstResult(
          async () =>
            answer({ created: describeSaved(await createIssue(actor, { ...rest, title, typeId, areaId }, options)) }),
          async ({ issueKey: key }) =>
            answer({ repeated: REPEATED, created: describeSaved(await getIssue(actor, key)) }),
        );
      } catch (error) {
        if (error instanceof WorkError && error.code === "SIMILAR_ISSUES") return listSimilar(actor, error.similar);
        throw error;
      }
    },
  });

  addTool("update_issue", {
    description:
      "Change an issue. Give only what should change. Closing it (DONE, CANCELED or DUPLICATE) needs its sub-issues to be " +
      "closed. The old values stay in its activity.",
    input: updateInput,
    run: async (actor, { key, version, ...values }) =>
      answer({ saved: describeSaved(await updateIssue(actor, key, { version, ...(await toTracker(actor, values)) })) }),
  });

  addTool("add_comment", {
    description: "Comment on an issue in Markdown: what you did, what you found, or a question.",
    input: z.strictObject({
      key: issueKey,
      body: z.string().min(1).max(20_000).describe("Markdown. @handle mentions a person, EV-12 links an issue"),
    }),
    run: (actor, { key, body }) =>
      orFirstResult(
        async () =>
          answer({ added: { commentId: (await addComment(actor, key, { body })).id, url: urlOf(savedKey(key)) } }),
        async ({ issueKey: found, commentId }) =>
          answer({ repeated: REPEATED, added: { commentId, url: urlOf(found) } }),
      ),
  });
};
