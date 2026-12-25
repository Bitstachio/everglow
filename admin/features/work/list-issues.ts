import "server-only";
import { z } from "zod";
import type { Actor } from "@/features/work/access";
import { withWorkDatabase } from "@/features/work/database";
import type { Prisma } from "@/features/work/generated/client";
import { IssuePriority, IssueStatus } from "@/features/work/generated/enums";
import { parseInput, storable } from "@/features/work/input";
import { readIssueKey } from "@/features/work/issue-key";
import { issueSummarySelect, progressOf, toIssue } from "@/features/work/issue-shape";
import { pageSchema, readCursor, toPage } from "@/features/work/page";

/** In a list of choices, null is "Unassigned" or "No Project". Choices in one list add up; the lists narrow. */
const filterSchema = z.strictObject({
  search: z.string().trim().max(200).refine(storable).optional(),
  statuses: z.array(z.enum(IssueStatus)).optional(),
  priorities: z.array(z.enum(IssuePriority)).optional(),
  typeIds: z.array(z.uuid()).optional(),
  areaIds: z.array(z.uuid()).optional(),
  labelIds: z.array(z.uuid()).optional(),
  projectIds: z.array(z.uuid().nullable()).optional(),
  assigneeIds: z.array(z.uuid().nullable()).optional(),
});

const listSchema = z.strictObject({ ...filterSchema.shape, ...pageSchema.shape });

export type IssueFilter = z.input<typeof filterSchema>;
export type ListIssuesInput = z.input<typeof listSchema>;

/** Prisma passes these through, and Postgres would read them as "anything". */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

/** Each word is looked for in every issue, so a search with a hundred of them would keep the database from the others. */
const MAX_WORDS = 10;

/** The number of the one issue that a search asks for, by its key or its bare number. */
export const readSearchedNumber = (search: string) => readIssueKey(search) ?? readIssueKey(`EV-${search}`);

/**
 * Every word has to be in the title or the description, up to the first ten different ones. A key or a bare number also
 * finds that issue.
 */
const matchSearch = (search: string): Prisma.IssueWhereInput => {
  const words = [...new Set(search.toLowerCase().split(/\s+/))].slice(0, MAX_WORDS);
  const everyWord = words.map((word) => {
    const contains = { contains: escapeLike(word), mode: "insensitive" } as const;
    return { OR: [{ title: contains }, { description: contains }] };
  });
  const number = readSearchedNumber(search);
  return number === null ? { AND: everyWord } : { OR: [{ number }, { AND: everyWord }] };
};

/** `in` never matches an empty column, so "Unassigned" needs a condition of its own. */
const matchIds = (ids: (string | null)[]) => ({ in: ids.filter((id) => id !== null) });

const matchFilter = (filter: z.output<typeof filterSchema>): Prisma.IssueWhereInput => {
  const { search, statuses, priorities, typeIds, areaIds, labelIds, projectIds, assigneeIds } = filter;
  const conditions: Prisma.IssueWhereInput[] = [];

  if (search) conditions.push(matchSearch(search));
  if (statuses?.length) conditions.push({ status: { in: statuses } });
  if (priorities?.length) conditions.push({ priority: { in: priorities } });
  if (typeIds?.length) conditions.push({ typeId: { in: typeIds } });
  if (areaIds?.length) conditions.push({ areaId: { in: areaIds } });
  if (labelIds?.length) conditions.push({ labels: { some: { labelId: { in: labelIds } } } });
  if (projectIds?.length) {
    const none = projectIds.includes(null) ? [{ projectId: null }] : [];
    conditions.push({ OR: [{ projectId: matchIds(projectIds) }, ...none] });
  }
  if (assigneeIds?.length) {
    const none = assigneeIds.includes(null) ? [{ assigneeId: null }] : [];
    conditions.push({ OR: [{ assigneeId: matchIds(assigneeIds) }, ...none] });
  }
  return { AND: conditions };
};

/**
 * Last updated first. An issue updated while someone pages moves to the top, so they see it on their next visit.
 *
 * The issue whose key was searched stands before all of them, because any later one that only names it would push it
 * down. It is the first of the page, so ask for at least two.
 */
export const listIssues = async (_actor: Actor, input: ListIssuesInput = {}) => {
  const { cursor, limit, ...filter } = parseInput(listSchema, input);
  const after = readCursor(cursor);

  const number = readSearchedNumber(filter.search ?? "");
  const where = matchFilter(filter);
  const select = { id: true, ...issueSummarySelect, subIssues: { select: { status: true } } } as const;

  const { asked, rows } = await withWorkDatabase(async (db) => {
    const asked =
      number !== null && !after ? await db.issue.findFirst({ where: { AND: [where, { number }] }, select }) : null;
    const rows = await db.issue.findMany({
      where: {
        AND: where,
        NOT: number === null ? undefined : { number },
        OR: after ? [{ updatedAt: { lt: after.at } }, { updatedAt: after.at, id: { lt: after.id } }] : undefined,
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      select,
    });
    return { asked, rows };
  });
  const room = asked ? Math.max(limit - 1, 1) : limit;
  const { page, nextCursor } = toPage(rows, room, ({ updatedAt, id }) => ({ at: updatedAt, id }));
  const issues = [...(asked ? [asked] : []), ...page].map(({ id: _, subIssues, ...row }) => ({
    ...toIssue(row),
    subIssueProgress: progressOf(subIssues),
  }));
  return { issues, nextCursor };
};

export type IssueSummary = Awaited<ReturnType<typeof listIssues>>["issues"][number];

/** How many issues each status has under a filter: the numbers beside the list's headings and the board's columns. */
export const countIssues = async (_actor: Actor, input: IssueFilter = {}) => {
  const filter = parseInput(filterSchema, input);
  const groups = await withWorkDatabase((db) =>
    db.issue.groupBy({ by: ["status"], where: matchFilter(filter), _count: true }),
  );
  const counts = new Map(groups.map((group) => [group.status, group._count]));
  return Object.values(IssueStatus).map((status) => ({ status, count: counts.get(status) ?? 0 }));
};
