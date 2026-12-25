import "server-only";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { type Actor, requireWrite } from "@/features/work/access";
import { type FieldChange, recordActivity } from "@/features/work/activity";
import { recordAgentChange, requireMayChange } from "@/features/work/agent-changes";
import { requireChoices } from "@/features/work/choices";
import { issueFields } from "@/features/work/create-issue";
import { inWorkTransaction, type WorkTransaction } from "@/features/work/database";
import { parseInput } from "@/features/work/input";
import { requireIssueNumber } from "@/features/work/issue-key";
import { type IssueDetails, requireIssue } from "@/features/work/issue-shape";
import { saveMentions } from "@/features/work/mentions";
import { findRelated, lockRelations, recordOnParent, requireSoundRelations } from "@/features/work/relations";
import { WorkError } from "@/features/work/work-error";

const updateIssueSchema = z.strictObject({
  /** The version of the issue the person was looking at. */
  version: z.int().positive(),
  ...z.object(issueFields).partial().shape,
});

export type UpdateIssueInput = z.input<typeof updateIssueSchema>;
type IssueValues = Omit<z.output<typeof updateIssueSchema>, "version">;

/**
 * Makes other edits of the same issue wait for this transaction. Not FOR UPDATE: that would also hold up anyone
 * saving something that only points at the issue, and two of those could wait for each other for ever.
 */
const lockIssue = async (tx: WorkTransaction, number: number) => {
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Issue" WHERE "number" = ${number} FOR NO KEY UPDATE`;
  if (!row) throw new WorkError("NOT_FOUND");
  return row.id;
};

const valuesOf = (issue: IssueDetails): Required<IssueValues> => ({
  title: issue.title,
  description: issue.description,
  status: issue.status,
  priority: issue.priority,
  typeId: issue.type.id,
  areaId: issue.area.id,
  projectId: issue.project?.id ?? null,
  assigneeId: issue.assignee?.id ?? null,
  labelIds: issue.labels.map(({ id }) => id),
  parentKey: issue.parent?.key ?? null,
  blockedByKeys: issue.blockedBy.map(({ key }) => key),
});

const changesRelations = ({ status, parentKey, blockedByKeys }: IssueValues) =>
  status !== undefined || parentKey !== undefined || blockedByKeys !== undefined;

/** Forms send every field, so only the ones that are really different count. */
const pickChanged = (current: Required<IssueValues>, wanted: IssueValues): IssueValues => {
  const sorted = (value: unknown) => (Array.isArray(value) ? value.toSorted() : value);
  const changed = Object.entries(wanted).filter(
    ([field, value]) =>
      value !== undefined && !isDeepStrictEqual(sorted(value), sorted(current[field as keyof IssueValues])),
  );
  return Object.fromEntries(changed);
};

const named = (thing: { id: string; name: string }) => ({ id: thing.id, name: thing.name });

const titled = (issue: { key: string; title: string }) => ({ key: issue.key, title: issue.title });

const describeChanges = (before: IssueDetails, after: IssueDetails, changed: IssueValues): FieldChange[] => {
  const changes: FieldChange[] = [];
  if ("title" in changed) changes.push({ field: "title", from: before.title, to: after.title });
  if ("description" in changed) changes.push({ field: "description", from: before.description });
  if ("status" in changed) changes.push({ field: "status", from: before.status, to: after.status });
  if ("priority" in changed) changes.push({ field: "priority", from: before.priority, to: after.priority });
  if ("typeId" in changed) changes.push({ field: "type", from: before.type, to: after.type });
  if ("areaId" in changed) changes.push({ field: "area", from: before.area, to: after.area });
  if ("projectId" in changed) changes.push({ field: "project", from: before.project, to: after.project });
  if ("assigneeId" in changed) {
    const [from, to] = [before.assignee, after.assignee].map((member) => member && named(member));
    changes.push({ field: "assignee", from: from ?? null, to: to ?? null });
  }
  if ("labelIds" in changed) changes.push({ field: "labels", from: before.labels, to: after.labels });
  if ("parentKey" in changed) {
    const [from, to] = [before.parent, after.parent].map((parent) => parent && titled(parent));
    changes.push({ field: "parent", from: from ?? null, to: to ?? null });
  }
  if ("blockedByKeys" in changed) {
    changes.push({ field: "blockedBy", from: before.blockedBy.map(titled), to: after.blockedBy.map(titled) });
  }
  return changes;
};

/**
 * Saves the fields that are given and leaves the rest. Refuses with CHANGED_SINCE when the issue has a newer version
 * than the one named, so nobody overwrites an edit they haven't seen. When it already says all of what is sent, there
 * is nothing to overwrite, and that is a success whatever the version.
 */
export const updateIssue = async (actor: Actor, key: string, input: UpdateIssueInput) => {
  requireWrite(actor);
  const number = requireIssueNumber(key);
  const { version, ...wanted } = parseInput(updateIssueSchema, input);

  return inWorkTransaction(async (tx) => {
    await requireMayChange(tx, actor);
    if (changesRelations(wanted)) await lockRelations(tx);
    const id = await lockIssue(tx, number);
    const before = await requireIssue(tx, id);
    const changed = pickChanged(valuesOf(before), wanted);
    // Before the version is compared: when an answer got lost, the same edit comes again with an old one.
    if (!Object.keys(changed).length) return before;
    if (before.version !== version) throw new WorkError("CHANGED_SINCE");

    // A label the issue already has may be archived by now, and it still stays.
    const addedLabelIds = changed.labelIds?.filter((labelId) => !before.labels.some((label) => label.id === labelId));
    await requireChoices(tx, { ...changed, labelIds: addedLabelIds });

    const at = new Date();
    const { labelIds, parentKey, blockedByKeys, ...values } = changed;
    const { parentId, blockedByIds } = await findRelated(tx, before.key, { parentKey, blockedByKeys });
    await tx.issue.update({
      where: { id },
      data: {
        ...values,
        parentId,
        labels: labelIds && { deleteMany: {}, create: labelIds.map((labelId) => ({ labelId })) },
        blockedBy: blockedByIds && { deleteMany: {}, create: blockedByIds.map((blockedById) => ({ blockedById })) },
        version: { increment: 1 },
        updatedAt: at,
      },
    });
    if (values.description !== undefined) {
      await saveMentions(tx, { issueId: id, commentId: null, markdown: values.description });
    }
    const after = await requireIssue(tx, id);
    if (changesRelations(changed)) await requireSoundRelations(tx, id, after);
    const entries = describeChanges(before, after, changed).map((data) => ({ kind: "CHANGED", data }) as const);
    await recordActivity(tx, { actor, at, issueId: id, entries });
    await recordAgentChange(tx, { actor, at, issueId: id, kind: "CHANGED" });
    await recordOnParent(tx, { actor, at, before, after });
    return after;
  });
};
