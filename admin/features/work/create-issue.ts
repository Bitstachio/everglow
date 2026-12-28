import "server-only";
import { z } from "zod";
import { type Actor, requireWrite } from "@/features/work/access";
import { madeBy, recordActivity } from "@/features/work/activity";
import { fingerprintOf, recordAgentChange, requireMayChange } from "@/features/work/agent-changes";
import { requireChoices } from "@/features/work/choices";
import { inWorkTransaction } from "@/features/work/database";
import { IssuePriority, IssueStatus } from "@/features/work/generated/enums";
import { issueKeySchema, markdownSchema, parseInput, titleSchema } from "@/features/work/input";
import { requireIssue } from "@/features/work/issue-shape";
import { saveMentions } from "@/features/work/mentions";
import { refuseSimilar } from "@/features/work/similar-issues";
import { findRelated, lockRelations, recordOnParent, requireSoundRelations } from "@/features/work/relations";
import { claimRequest, recordRequest, type RequestOptions } from "@/features/work/request-keys";

/** The values an issue holds, checked one by one. Editing uses the same ones. */
export const issueFields = {
  title: titleSchema,
  description: markdownSchema,
  status: z.enum(IssueStatus),
  priority: z.enum(IssuePriority),
  typeId: z.uuid(),
  areaId: z.uuid(),
  projectId: z.uuid().nullable(),
  assigneeId: z.uuid().nullable(),
  labelIds: z.array(z.uuid()).transform((ids) => [...new Set(ids)]),
  parentKey: issueKeySchema.nullable(),
  blockedByKeys: z
    .array(issueKeySchema)
    .max(50)
    .transform((keys) => [...new Set(keys)]),
};

const createIssueSchema = z.strictObject({
  ...issueFields,
  description: issueFields.description.default(""),
  status: issueFields.status.default("BACKLOG"),
  priority: issueFields.priority.default("NONE"),
  projectId: issueFields.projectId.default(null),
  assigneeId: issueFields.assigneeId.default(null),
  labelIds: issueFields.labelIds.default([]),
  parentKey: issueFields.parentKey.default(null),
  blockedByKeys: issueFields.blockedByKeys.default([]),
});

export type CreateIssueInput = z.input<typeof createIssueSchema>;

type CreateOptions = RequestOptions & {
  /** For an agent: issues with a similar title that it looked at and found to be about something else. */
  notDuplicateOf?: string[];
};

export const createIssue = async (
  actor: Actor,
  input: CreateIssueInput,
  { notDuplicateOf = [], requestKey }: CreateOptions = {},
) => {
  requireWrite(actor);
  const issueInput = parseInput(createIssueSchema, input);
  const { labelIds, parentKey, blockedByKeys, ...values } = issueInput;
  const fingerprint = fingerprintOf("CREATED", issueInput);
  const request = { actor, requestKey, fingerprint };

  return inWorkTransaction(async (tx) => {
    const earlier = await claimRequest(tx, request);
    if (earlier) return requireIssue(tx, earlier.issueId);
    await requireMayChange(tx, actor, fingerprint);
    if (actor.kind === "AGENT") {
      // After the check for a repeated call, which would otherwise find the issue its first call made. The parent and the
      // blockers are known already.
      await refuseSimilar(tx, values.title, [...notDuplicateOf, ...blockedByKeys, parentKey ?? ""]);
    }
    if (parentKey || blockedByKeys.length) await lockRelations(tx);
    await requireChoices(tx, { ...values, labelIds });
    const { parentId, blockedByIds = [] } = await findRelated(tx, null, { parentKey, blockedByKeys });

    const at = new Date();
    const { actorId, actingForId } = madeBy(actor);
    const { id } = await tx.issue.create({
      data: {
        ...values,
        parentId,
        labels: { create: labelIds.map((labelId) => ({ labelId })) },
        blockedBy: { create: blockedByIds.map((blockedById) => ({ blockedById })) },
        createdById: actorId,
        createdForId: actingForId,
        createdAt: at,
        updatedAt: at,
      },
      select: { id: true },
    });
    await saveMentions(tx, { issueId: id, commentId: null, markdown: values.description });
    await recordActivity(tx, { actor, at, issueId: id, entries: [{ kind: "CREATED", data: {} }] });
    await recordAgentChange(tx, { actor, at, issueId: id, kind: "CREATED", fingerprint });
    await recordRequest(tx, { ...request, issueId: id });

    const issue = await requireIssue(tx, id);
    if (parentKey || blockedByKeys.length) await requireSoundRelations(tx, id, issue);
    await recordOnParent(tx, { actor, at, before: null, after: issue });
    return issue;
  });
};
