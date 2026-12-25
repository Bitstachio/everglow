"use server";

import { refresh } from "next/cache";
import type { Actor } from "@/features/work/access";
import { connectAgent, type ConnectAgentInput, revokeAgent } from "@/features/work/agent-connections";
import { addComment, deleteComment, editComment } from "@/features/work/comments";
import { createIssue } from "@/features/work/create-issue";
import { type EditableIssue, toEditable } from "@/features/work/editable-issue";
import { findToLink, type FoundToLink, type Relation } from "@/features/work/find-to-link";
import { getIssue } from "@/features/work/get-issue";
import { describeRefusal, NOT_NOW, type Refusal } from "@/features/work/refusals";
import { updateIssue, type UpdateIssueInput } from "@/features/work/update-issue";
import { getWorkAccess } from "@/features/work/work-access";
import { WorkError, type WorkErrorCode } from "@/features/work/work-error";
import { ApiError } from "@/lib/api/api-error";

export type Answer<T> =
  | { saved: T; refusal?: undefined }
  | { refusal: Refusal; /** With "someone changed this": how it is now. */ newer?: EditableIssue };

/** Leaves the page only when someone is shut out: with every other answer they may be writing, and would lose it. */
const whoAsks = async (): Promise<Actor | Refusal> => {
  try {
    const access = await getWorkAccess();
    if (access.status === "in") return access.actor;
    // They may no longer read the tracker either, so the page goes away now, not at their next click.
    if (access.status === "no-access") refresh();
    return NOT_NOW[access.status];
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    console.error(error.message);
    return NOT_NOW.down;
  }
};

/** These are about another issue, and the page may still show that one as it was. Loading it again can't help more. */
const ABOUT_OTHERS = new Set<WorkErrorCode>(["OPEN_SUB_ISSUES", "PARENT_CLOSED"]);

/**
 * Anyone can call these with anything: a browser sends the values. So each asks again who this is, and the tracker's own
 * functions check every value and whether this person may do it. The guard has already refused a request from another
 * site or without a session.
 */
const run = async <T>(
  change: (actor: Actor) => Promise<T>,
  readNewer?: (actor: Actor) => Promise<EditableIssue>,
): Promise<Answer<T>> => {
  const actor = await whoAsks();
  if ("message" in actor) return { refusal: actor };

  try {
    const saved = await change(actor);
    // Shows the page as it is now, together with the answer.
    refresh();
    return { saved };
  } catch (error) {
    if (!(error instanceof WorkError)) throw error;
    // A refusal is an everyday answer. An outage belongs in the log, and the message never holds what was written.
    if (error.code === "UNAVAILABLE") console.error(error.message);
    const refusal = describeRefusal(error);
    // The page shows something that is no longer so, and what someone chooses next should build on how it is now.
    if (refusal.next === "reload" || ABOUT_OTHERS.has(error.code)) refresh();
    if (error.code !== "CHANGED_SINCE" || !readNewer) return { refusal };
    // Without the newer version the refusal still says what to do.
    return { refusal, newer: await readNewer(actor).catch(() => undefined) };
  }
};

/**
 * Three forms make something new, and each sends the key of its form (lib/request-key.ts), because a browser sends a
 * request again by itself when the connection drops. A page from before an update may send none.
 */
type RequestKey = string | undefined;

/** The new issue's key. */
export const addIssue = async (
  input: Parameters<typeof createIssue>[1],
  requestKey: RequestKey,
): Promise<Answer<string>> => run(async (actor) => (await createIssue(actor, input, { requestKey })).key);

const requireText = (value: unknown) => {
  if (typeof value !== "string") throw new WorkError("NOT_FOUND");
  return value;
};

/** Saves the fields that are named, if the issue is still at this version. Answers with the issue as it is then. */
export const saveIssue = async (key: string, input: UpdateIssueInput): Promise<Answer<EditableIssue>> =>
  run(
    async (actor) => toEditable(await updateIssue(actor, requireText(key), input)),
    async (actor) => toEditable(await getIssue(actor, key)),
  );

/** The issues that match, for choosing one. Null when nobody could look. */
export const searchIssues = async (key: string, relation: Relation, search: string): Promise<FoundToLink | null> => {
  const actor = await whoAsks();
  if ("message" in actor) return null;
  try {
    return await findToLink(actor, requireText(key), { relation, search: requireText(search) });
  } catch (error) {
    if (!(error instanceof WorkError)) throw error;
    if (error.code === "UNAVAILABLE") console.error(error.message);
    return null;
  }
};

export const sendComment = async (key: string, body: string, requestKey: RequestKey): Promise<Answer<null>> =>
  run(async (actor) => {
    await addComment(actor, requireText(key), { body }, { requestKey });
    return null;
  });

/** A comment, and the version of it the person was looking at. */
type CommentAt = { id: string; version: number };

/** Answers with the comment's new version. */
export const changeComment = async (at: CommentAt, body: string): Promise<Answer<number>> =>
  run(async (actor) => (await editComment(actor, at.id, { version: at.version, body })).version);

export const removeComment = async (at: CommentAt): Promise<Answer<null>> =>
  run(async (actor) => {
    await deleteComment(actor, at.id, { version: at.version });
    return null;
  });

/** Lets an agent act for whoever asks. Answers with its key, which can't be read again. */
export const connectOwnAgent = async (input: ConnectAgentInput, requestKey: RequestKey): Promise<Answer<string>> =>
  run(async (actor) => (await connectAgent(actor, input, { requestKey })).key);

/** Stops an agent at once: one of your own, or anyone's when you are staff. */
export const stopAgent = async (connectionId: string): Promise<Answer<null>> =>
  run(async (actor) => {
    await revokeAgent(actor, connectionId);
    return null;
  });
