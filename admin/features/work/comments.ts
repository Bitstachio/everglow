import "server-only";
import { z } from "zod";
import { type Actor, requireWrite } from "@/features/work/access";
import { type ActivityEntry, madeBy, recordActivity } from "@/features/work/activity";
import { fingerprintOf, recordAgentChange, requireMayChange } from "@/features/work/agent-changes";
import { inWorkTransaction, withWorkDatabase, type WorkTransaction } from "@/features/work/database";
import { commentBodySchema, parseInput } from "@/features/work/input";
import { requireIssueNumber } from "@/features/work/issue-key";
import { commentSelect, toComment } from "@/features/work/issue-shape";
import { saveMentions } from "@/features/work/mentions";
import { type PageInput, pageSchema, readCursor, toPage } from "@/features/work/page";
import { claimRequest, recordRequest, type RequestOptions } from "@/features/work/request-keys";
import { WorkError } from "@/features/work/work-error";

const addSchema = z.strictObject({ body: commentBodySchema });
/** The version of the comment the person was looking at. */
const versionSchema = z.strictObject({ version: z.int().positive() });
const editSchema = versionSchema.extend({ body: commentBodySchema });

const requireIssueId = async (db: WorkTransaction, key: string) => {
  const issue = await db.issue.findUnique({ where: { number: requireIssueNumber(key) }, select: { id: true } });
  if (!issue) throw new WorkError("NOT_FOUND");
  return issue.id;
};

const readComment = async (tx: WorkTransaction, id: string) =>
  toComment(await tx.comment.findUniqueOrThrow({ where: { id }, select: commentSelect }));

type CommentChange = {
  actor: Actor;
  at: Date;
  issueId: string;
  commentId: string;
  kind: "COMMENTED" | "COMMENT_EDITED" | "COMMENT_DELETED";
  fingerprint?: string;
};

/** A comment moves its issue up the list, like any other change to it. */
const recordCommentChange = async (tx: WorkTransaction, change: CommentChange) => {
  const { actor, at, issueId, commentId, kind } = change;
  const entry: ActivityEntry = { kind, data: { commentId } };
  await tx.issue.update({ where: { id: issueId }, data: { updatedAt: at } });
  await recordActivity(tx, { actor, at, issueId, entries: [entry] });
  await recordAgentChange(tx, change);
};

/** Newest first, like every list here. A screen that reads downwards turns the page over. */
export const listComments = async (_actor: Actor, key: string, input: PageInput = {}) => {
  const { cursor, limit } = parseInput(pageSchema, input);
  const after = readCursor(cursor);

  const rows = await withWorkDatabase(async (db) =>
    db.comment.findMany({
      where: {
        issueId: await requireIssueId(db, key),
        deletedAt: null,
        OR: after ? [{ createdAt: { lt: after.at } }, { createdAt: after.at, id: { lt: after.id } }] : undefined,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      select: commentSelect,
    }),
  );
  const { page, nextCursor } = toPage(rows, limit, ({ createdAt, id }) => ({ at: createdAt, id }));
  return { comments: page.map(toComment), nextCursor };
};

export const addComment = async (
  actor: Actor,
  key: string,
  input: z.input<typeof addSchema>,
  { requestKey }: RequestOptions = {},
) => {
  requireWrite(actor);
  const { body } = parseInput(addSchema, input);
  const fingerprint = fingerprintOf("COMMENTED", [requireIssueNumber(key), body]);
  const request = { actor, requestKey, fingerprint };

  return inWorkTransaction(async (tx) => {
    const earlier = await claimRequest(tx, request);
    if (earlier?.commentId) return readComment(tx, earlier.commentId);
    await requireMayChange(tx, actor, fingerprint);
    const issueId = await requireIssueId(tx, key);
    const at = new Date();
    const { actorId, actingForId } = madeBy(actor);
    const data = { issueId, body, authorId: actorId, actingForId, createdAt: at };
    const { id: commentId } = await tx.comment.create({ data, select: { id: true } });
    await saveMentions(tx, { issueId, commentId, markdown: body });
    await recordCommentChange(tx, { actor, at, issueId, commentId, kind: "COMMENTED", fingerprint });
    await recordRequest(tx, { ...request, issueId, commentId });
    return readComment(tx, commentId);
  });
};

type StoredComment = {
  issueId: string;
  authorId: string;
  actingForId: string | null;
  version: number;
  body: string;
  deletedAt: Date | null;
};

/** People change what they wrote and what an agent wrote for them. An agent changes only what it wrote for this person. */
export const isTheirs = (actor: Actor, { authorId, actingForId }: Pick<StoredComment, "authorId" | "actingForId">) =>
  actor.kind === "PERSON"
    ? authorId === actor.id || actingForId === actor.id
    : authorId === actor.id && actingForId === actor.actingForId;

/** Makes other changes to the comment wait, then checks that it is this person's to change. */
const lockComment = async (tx: WorkTransaction, actor: Actor, id: string) => {
  const [comment] = await tx.$queryRaw<StoredComment[]>`
    SELECT "issueId", "authorId", "actingForId", "version", "body", "deletedAt" FROM "Comment"
    WHERE "id" = ${id}::uuid FOR NO KEY UPDATE`;
  if (!comment) throw new WorkError("NOT_FOUND");
  if (!isTheirs(actor, comment)) throw new WorkError("NOT_YOURS");
  return comment;
};

const requireVersion = (comment: StoredComment, version: number) => {
  if (comment.version !== version) throw new WorkError("CHANGED_SINCE");
};

const requireCommentId = (id: string) => {
  if (!z.uuid().safeParse(id).success) throw new WorkError("NOT_FOUND");
  return id;
};

export const editComment = async (actor: Actor, id: string, input: z.input<typeof editSchema>) => {
  requireWrite(actor);
  const commentId = requireCommentId(id);
  const { version, body } = parseInput(editSchema, input);

  return inWorkTransaction(async (tx) => {
    await requireMayChange(tx, actor);
    const comment = await lockComment(tx, actor, commentId);
    if (comment.deletedAt) throw new WorkError("NOT_FOUND");
    // It says so already, perhaps since a try whose answer got lost.
    if (comment.body === body) return readComment(tx, commentId);
    requireVersion(comment, version);
    const { issueId } = comment;
    const at = new Date();
    await tx.comment.update({ where: { id }, data: { body, version: { increment: 1 }, editedAt: at } });
    await saveMentions(tx, { issueId, commentId, markdown: body });
    await recordCommentChange(tx, { actor, at, issueId, commentId, kind: "COMMENT_EDITED" });
    return readComment(tx, commentId);
  });
};

/** For people only. The text is gone for good; the activity keeps that there was a comment and who deleted it. */
export const deleteComment = async (actor: Actor, id: string, input: z.input<typeof versionSchema>) => {
  if (actor.kind === "AGENT") throw new WorkError("PEOPLE_ONLY");
  const commentId = requireCommentId(id);
  const { version } = parseInput(versionSchema, input);

  await inWorkTransaction(async (tx) => {
    const comment = await lockComment(tx, actor, commentId);
    // What they want is so already, perhaps since a try whose answer got lost.
    if (comment.deletedAt) return;
    requireVersion(comment, version);
    const { issueId } = comment;
    const at = new Date();
    await tx.comment.update({ where: { id }, data: { body: "", version: { increment: 1 }, deletedAt: at } });
    await tx.mention.deleteMany({ where: { commentId } });
    // Whoever deletes it and sends the same form again wants it back, not an answer that it is there.
    await tx.requestKey.deleteMany({ where: { memberId: actor.id, commentId } });
    await recordCommentChange(tx, { actor, at, issueId, commentId, kind: "COMMENT_DELETED" });
  });
};
