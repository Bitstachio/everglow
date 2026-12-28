import "server-only";
import { z } from "zod";
import { answer } from "@/features/mcp/answers";
import { chooser } from "@/features/mcp/choose";
import { countFitting, describeComment, describeIssue, describeSummary } from "@/features/mcp/describe";
import type { AddTool } from "@/features/mcp/tool";
import { listChoices } from "@/features/work/choices";
import { listComments } from "@/features/work/comments";
import { IssuePriority, IssueStatus } from "@/features/work/generated/enums";
import { getIssue } from "@/features/work/get-issue";
import { listIssues } from "@/features/work/list-issues";

const COMMENTS_PAGE = 10;

export const issueKey = z.string().describe('The issue\'s key, such as "EV-412"');
/** No longer than there are values. */
const listOf = <T extends Record<string, string>>(values: T) => z.array(z.enum(values)).max(Object.keys(values).length);
const names = z.array(z.string()).max(20);
const cursor = z.string().optional().describe("nextCursor from the answer before, for the next page");

const searchInput = z.strictObject({
  query: z.string().max(200).optional().describe("Words that must all be in the title or description, or a key"),
  status: listOf(IssueStatus).optional().describe("Leave out for every status, closed ones included"),
  priority: listOf(IssuePriority).optional(),
  type: names.optional(),
  area: names.optional(),
  label: names.optional(),
  project: names.optional().describe('Names, or "none"'),
  assignee: names.optional().describe('Handles, "me" for the person you work for, or "none"'),
  limit: z.int().min(1).max(50).default(20),
  cursor,
});

const getInput = z.strictObject({
  key: issueKey,
  description_from: z.int().min(0).default(0).describe("descriptionPart.next, to read on in a long description"),
  comments_cursor: z.string().optional().describe("nextCursor of the comments, for older ones"),
});

export const addReadTools = (addTool: AddTool) => {
  addTool("search_issues", {
    description:
      "Find issues, last updated first. Each filter narrows the result; several values in one filter add up. Answers " +
      "without descriptions: use get_issue for those.",
    input: searchInput,
    run: async (actor, { query, status, priority, limit, cursor: after, ...wanted }) => {
      const { type, area, label, project, assignee } = wanted;
      const isNamed = [type, area, label, project, assignee].some((list) => list?.length);
      const choose = isNamed ? await chooser(actor) : null;
      const { issues, nextCursor } = await listIssues(actor, {
        search: query,
        statuses: status,
        priorities: priority,
        ...(choose && {
          typeIds: type?.map(choose.type),
          areaIds: area?.map(choose.area),
          labelIds: label?.map(choose.label),
          projectIds: project?.map(choose.project),
          assigneeIds: assignee?.map(choose.assignee),
        }),
        limit,
        cursor: after,
      });
      return answer({ issues: issues.map(describeSummary), nextCursor });
    },
  });

  addTool("get_issue", {
    description:
      "Read one issue: its fields, description, sub-issues, what blocks it, and its newest comments. A long description " +
      "comes in parts. update_issue needs the version from here.",
    input: getInput,
    run: async (actor, { key, description_from: from, comments_cursor: after }) => {
      const issue = await getIssue(actor, key);
      let page = await listComments(actor, issue.key, { limit: COMMENTS_PAGE, cursor: after });
      const fitting = countFitting(page.comments);
      // Asked again for fewer, because the cursor has to point after the last one that is shown.
      if (fitting < page.comments.length) {
        page = await listComments(actor, issue.key, { limit: fitting, cursor: after });
      }
      return answer({
        issue: describeIssue(issue, from),
        comments: { newestFirst: page.comments.map(describeComment), nextCursor: page.nextCursor },
      });
    },
  });

  addTool("list_options", {
    description: "The statuses, priorities, types, areas, labels, projects and people there are to choose from.",
    input: z.strictObject({}),
    run: async (actor) => {
      const { statuses, priorities, types, areas, labels, projects, members } = await listChoices(actor);
      const onlyNames = (choices: { name: string }[]) => choices.map(({ name }) => name);
      const personId = actor.kind === "AGENT" ? actor.actingForId : actor.id;
      return answer({
        youActFor: members.find(({ id }) => id === personId)?.handle,
        statuses,
        priorities,
        types: onlyNames(types),
        areas: onlyNames(areas),
        labels: onlyNames(labels),
        projects: onlyNames(projects),
        people: members.map(({ handle, name, kind }) => ({ handle, name, ...(kind === "AGENT" && { isAgent: true }) })),
      });
    },
  });
};
