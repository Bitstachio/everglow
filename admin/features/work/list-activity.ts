import "server-only";
import type { Actor } from "@/features/work/access";
import type { ActivityEntry } from "@/features/work/activity";
import { withWorkDatabase } from "@/features/work/database";
import { parseInput } from "@/features/work/input";
import { requireIssueNumber } from "@/features/work/issue-key";
import { memberSelect } from "@/features/work/issue-shape";
import { type PageInput, pageSchema, readCursor, toPage } from "@/features/work/page";
import { WorkError } from "@/features/work/work-error";

/** What happened to an issue, newest first. */
export const listActivity = async (_actor: Actor, key: string, input: PageInput = {}) => {
  const number = requireIssueNumber(key);
  const { cursor, limit } = parseInput(pageSchema, input);
  const after = readCursor(cursor);

  const rows = await withWorkDatabase(async (db) => {
    const issue = await db.issue.findUnique({ where: { number }, select: { id: true } });
    if (!issue) throw new WorkError("NOT_FOUND");
    return db.activity.findMany({
      where: {
        issueId: issue.id,
        OR: after ? [{ createdAt: { lt: after.at } }, { createdAt: after.at, id: { lt: after.id } }] : undefined,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      select: { id: true, kind: true, data: true, createdAt: true, actor: memberSelect, actingFor: memberSelect },
    });
  });
  const { page, nextCursor } = toPage(rows, limit, ({ createdAt, id }) => ({ at: createdAt, id }));
  // Only recordActivity() writes these, so the two columns hold what it was given.
  return {
    entries: page.map(({ kind, data, ...row }) => ({ ...row, ...({ kind, data } as ActivityEntry) })),
    nextCursor,
  };
};
