import "server-only";
import { cache } from "react";
import type { Actor } from "@/features/work/access";
import { withWorkDatabase, type WorkTransaction } from "@/features/work/database";
import { IssuePriority, IssueStatus } from "@/features/work/generated/enums";
import { memberSelect } from "@/features/work/issue-shape";
import { WorkError } from "@/features/work/work-error";

const inUse = { archivedAt: null };
const catalog = { where: inUse, select: { id: true, name: true }, orderBy: { position: "asc" } } as const;

/**
 * Everything there is to choose from when making, editing or filtering issues. Asked for once per page: the filters and
 * the rows both need it.
 */
export const listChoices = cache((_actor: Actor) =>
  withWorkDatabase(async (db) => {
    const [types, areas, labels, projects, members] = await Promise.all([
      db.issueType.findMany(catalog),
      db.area.findMany(catalog),
      db.label.findMany(catalog),
      db.project.findMany({ where: inUse, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      db.member.findMany({ where: { deactivatedAt: null }, ...memberSelect, orderBy: { name: "asc" } }),
    ]);
    return {
      statuses: Object.values(IssueStatus),
      priorities: Object.values(IssuePriority),
      types,
      areas,
      labels,
      projects,
      members,
    };
  }),
);

export type Choices = Awaited<ReturnType<typeof listChoices>>;

export type ChosenIds = {
  typeId?: string;
  areaId?: string;
  projectId?: string | null;
  assigneeId?: string | null;
  labelIds?: string[];
};

/**
 * Refuses a choice that doesn't exist or was taken off the list. Only pass what is being newly chosen: an issue may
 * keep an archived project or a former teammate it already has.
 */
export const requireChoices = async (tx: WorkTransaction, chosen: ChosenIds) => {
  const { typeId, areaId, projectId, assigneeId, labelIds = [] } = chosen;
  const refused: string[] = [];

  if (typeId && !(await tx.issueType.count({ where: { id: typeId, ...inUse } }))) refused.push("typeId");
  if (areaId && !(await tx.area.count({ where: { id: areaId, ...inUse } }))) refused.push("areaId");
  if (projectId && !(await tx.project.count({ where: { id: projectId, ...inUse } }))) refused.push("projectId");
  if (assigneeId && !(await tx.member.count({ where: { id: assigneeId, deactivatedAt: null } }))) {
    refused.push("assigneeId");
  }
  if (labelIds.length && (await tx.label.count({ where: { id: { in: labelIds }, ...inUse } })) < labelIds.length) {
    refused.push("labelIds");
  }

  if (refused.length) throw new WorkError("INVALID_INPUT", { fields: refused });
};
