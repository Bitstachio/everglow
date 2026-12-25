import { describe, expect, it } from "vitest";
import type { Actor } from "@/features/work/access";
import { revokeAgent } from "@/features/work/agent-connections";
import { CHANGES_PER_HOUR } from "@/features/work/agent-rules";
import { addComment, deleteComment, editComment, listComments } from "@/features/work/comments";
import { inWorkTransaction, withWorkDatabase } from "@/features/work/database";
import type { Prisma } from "@/features/work/generated/client";
import { getIssue } from "@/features/work/get-issue";
import { listIssues } from "@/features/work/list-issues";
import { addAgent, addIssue, addPerson } from "@/features/work/testing/samples";
import { updateIssue } from "@/features/work/update-issue";

type Agent = Extract<Actor, { kind: "AGENT" }>;

const MINUTE = 60_000;
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * MINUTE);

const changes = () => withWorkDatabase((db) => db.agentChange.findMany({ orderBy: [{ createdAt: "asc" }] }));
const changeConnection = ({ connectionId: id }: Agent, data: Prisma.AgentConnectionUpdateInput) =>
  withWorkDatabase((db) => db.agentConnection.update({ where: { id }, data }));

/** As if the agent had been busy. */
const addPastChanges = async ({ connectionId }: Agent, key: string, count: number, createdAt: Date) => {
  const data = { connectionId, kind: "CHANGED", createdAt } as const;
  await withWorkDatabase(async (db) => {
    const issue = await db.issue.findUniqueOrThrow({ where: { number: Number(key.slice("EV-".length)) } });
    await db.agentChange.createMany({ data: Array.from({ length: count }, () => ({ ...data, issueId: issue.id })) });
  });
};

const setUp = async () => {
  const sam = await addPerson();
  const claude = await addAgent(sam);
  const { key } = await addIssue(sam);
  return { sam, claude, key };
};

/** Every way an agent can change something. */
const waysToChange = async () => {
  const { sam, claude, key } = await setUp();
  const { id } = await addComment(claude, key, { body: "Mine" });
  const ways: [string, () => Promise<unknown>][] = [
    ["creating", () => addIssue(claude, { title: "New" })],
    ["updating", () => updateIssue(claude, key, { version: 1, title: "Renamed" })],
    ["commenting", () => addComment(claude, key, { body: "More" })],
    ["editing a comment", () => editComment(claude, id, { version: 1, body: "Changed" })],
  ];
  return { sam, claude, key, ways };
};

describe("an agent whose connection stopped after its key was checked", () => {
  it.each([
    ["KEY_EXPIRED", { expiresAt: new Date(0) }],
    ["READ_ONLY", { canWrite: false }],
    ["NO_ACCESS", { person: { update: { deactivatedAt: new Date(0) } } }],
    ["NOT_CONFIRMED", { person: { update: { confirmedAt: null } } }],
  ] as [string, Prisma.AgentConnectionUpdateInput][])("%s stops every way to change something", async (code, data) => {
    const { claude, ways } = await waysToChange();
    await changeConnection(claude, data);
    for (const [, change] of ways) await expect(change()).rejects.toMatchObject({ code });
    expect(await changes()).toHaveLength(1);
  });

  it("KEY_REVOKED stops every way to change something", async () => {
    const { sam, claude, ways } = await waysToChange();
    await revokeAgent(sam, claude.connectionId);
    for (const [, change] of ways) await expect(change()).rejects.toMatchObject({ code: "KEY_REVOKED" });
    expect(await changes()).toHaveLength(1);
  });

  it("is refused by a change that waited while it was being revoked", async () => {
    const { sam, claude, key } = await setUp();
    let revoked = () => {};
    const held = new Promise<void>((resolve) => (revoked = resolve));
    const revoking = inWorkTransaction(async (tx) => {
      const data = { revokedAt: new Date(), revokedById: sam.id };
      await tx.agentConnection.update({ where: { id: claude.connectionId }, data });
      await held;
    });
    // Starts while the other transaction holds the connection.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const waiting = addComment(claude, key, { body: "Too late" });
    const outcome = expect(waiting).rejects.toMatchObject({ code: "KEY_REVOKED" });
    setTimeout(revoked, 200);
    await revoking;
    await outcome;
    expect((await listComments(sam, key)).comments).toHaveLength(0);
  });

  it("can't use one person's connection for another person", async () => {
    const { claude, key } = await setUp();
    const dana = await addPerson("Dana Okafor", "dana");
    const forged = { ...claude, actingForId: dana.id };
    await expect(addComment(forged, key, { body: "Hi" })).rejects.toMatchObject({ code: "KEY_UNKNOWN" });
  });
});

describe("the hourly limit", () => {
  it("counts each change once, and nothing a person does", async () => {
    const { sam, claude, key } = await setUp();
    // Two fields and a parent: four entries in the activity, one change.
    await updateIssue(claude, key, { version: 1, title: "Renamed", priority: "HIGH" });
    const { key: child } = await addIssue(claude, { title: "Part", parentKey: key });
    const { id } = await addComment(claude, child, { body: "Started" });
    await updateIssue(sam, child, { version: 1, status: "TODO" });
    await deleteComment(sam, id, { version: 1 });

    expect(await changes()).toMatchObject([
      { kind: "CHANGED", commentId: null },
      { kind: "CREATED", commentId: null },
      { kind: "COMMENTED", commentId: id },
    ]);
  });

  it("doesn't count what changed nothing or was refused", async () => {
    const { claude, key } = await setUp();
    const { title } = await updateIssue(claude, key, { version: 1 });
    await updateIssue(claude, key, { version: 1, title });
    await expect(updateIssue(claude, key, { version: 9, title: "X" })).rejects.toMatchObject({ code: "CHANGED_SINCE" });
    await expect(addIssue(claude, { title: "New", parentKey: "EV-999999" })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(await changes()).toHaveLength(0);
  });

  it("stops every way to change something, and says when to go on", async () => {
    const { claude, key, ways } = await waysToChange();
    const oldest = minutesAgo(50);
    await addPastChanges(claude, key, CHANGES_PER_HOUR - 1, oldest);
    const retryAt = new Date(oldest.getTime() + 60 * MINUTE);
    for (const [, change] of ways) await expect(change()).rejects.toMatchObject({ code: "TOO_MANY_CHANGES", retryAt });
    await expect(getIssue(claude, key)).resolves.toMatchObject({ key });
  });

  it("forgets what is more than an hour old", async () => {
    const { claude, key } = await setUp();
    await addPastChanges(claude, key, CHANGES_PER_HOUR, minutesAgo(61));
    await expect(addComment(claude, key, { body: "Again" })).resolves.toBeDefined();
  });

  it("is for one connection, not for the person's others or the person", async () => {
    const { sam, claude, key } = await setUp();
    await addPastChanges(claude, key, CHANGES_PER_HOUR, minutesAgo(1));
    const other = await addAgent(sam);
    await expect(addComment(other, key, { body: "From the other one" })).resolves.toBeDefined();
    await expect(addComment(sam, key, { body: "From Sam" })).resolves.toBeDefined();
  });

  it("holds when calls come at once", async () => {
    const { sam, claude, key } = await setUp();
    await addPastChanges(claude, key, CHANGES_PER_HOUR - 2, minutesAgo(1));
    const calls = Array.from({ length: 8 }, (_, n) => addComment(claude, key, { body: `Comment ${n}` }));
    const results = await Promise.allSettled(calls);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(2);
    expect((await listComments(sam, key)).comments).toHaveLength(2);
    for (const result of results) {
      if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "TOO_MANY_CHANGES" });
    }
  });
});

describe("the same call again", () => {
  it("makes one issue, and names it", async () => {
    const { sam, claude } = await setUp();
    const { key } = await addIssue(claude, { title: "Only once" });
    const again = addIssue(claude, { title: " Only once " });
    await expect(again).rejects.toMatchObject({ code: "ALREADY_DONE", made: { issueKey: key, commentId: null } });
    expect((await listIssues(sam, { search: "Only once" })).issues).toHaveLength(1);
  });

  it("makes one issue when both calls come at once", async () => {
    const { sam, claude } = await setUp();
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => addIssue(claude, { title: "At once" })));
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const { issues } = await listIssues(sam, { search: "At once" });
    expect(issues).toHaveLength(1);
    for (const result of results) {
      const made = { issueKey: issues[0]!.key };
      if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "ALREADY_DONE", made });
    }
  });

  it("makes one comment, also at once, and another where it says something else", async () => {
    const { sam, claude, key } = await setUp();
    const { key: other } = await addIssue(sam);
    const results = await Promise.allSettled([1, 2, 3].map(() => addComment(claude, key, { body: "Tested." })));
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const [comment] = (await listComments(sam, key)).comments;
    const again = addComment(claude, key.toLowerCase(), { body: "Tested." });
    await expect(again).rejects.toMatchObject({ made: { issueKey: key, commentId: comment!.id } });

    await addComment(claude, key, { body: "Tested again." });
    await addComment(claude, other, { body: "Tested." });
    expect((await listComments(sam, key)).comments).toHaveLength(2);
  });

  it("is answered even when no change is left", async () => {
    const { claude, key } = await setUp();
    await addPastChanges(claude, key, CHANGES_PER_HOUR - 1, minutesAgo(1));
    await addComment(claude, key, { body: "The last one" });
    await expect(addComment(claude, key, { body: "The last one" })).rejects.toMatchObject({ code: "ALREADY_DONE" });
  });

  it("counts as new after an hour, from another connection, or from a person", async () => {
    const { sam, claude, key } = await setUp();
    const other = await addAgent(sam);
    await addComment(claude, key, { body: "Still open" });
    await expect(addComment(other, key, { body: "Still open" })).resolves.toBeDefined();
    await addComment(sam, key, { body: "Still open" });
    await expect(addComment(sam, key, { body: "Still open" })).resolves.toBeDefined();
    await withWorkDatabase((db) => db.agentChange.updateMany({ data: { createdAt: minutesAgo(61) } }));
    await expect(addComment(claude, key, { body: "Still open" })).resolves.toBeDefined();
  });

  it("keeps no text", async () => {
    const { claude, key } = await setUp();
    await addComment(claude, key, { body: "Something private" });
    expect(JSON.stringify(await changes())).not.toContain("private");
  });
});
