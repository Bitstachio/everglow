import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Actor } from "@/features/work/access";
import { connectAgent, findAgent, revokeAgent } from "@/features/work/agent-connections";
import { addComment, deleteComment, editComment } from "@/features/work/comments";
import { withWorkDatabase } from "@/features/work/database";
import { activityOf, addAgent, addIssue, addPerson, connect } from "@/features/work/testing/samples";
import { updateIssue } from "@/features/work/update-issue";

const countIssues = () => withWorkDatabase((db) => db.issue.count());
const countComments = () => withWorkDatabase((db) => db.comment.count());
const connections = () => withWorkDatabase((db) => db.agentConnection.findMany());
const numberOf = (key: string) => Number(key.replace("EV-", ""));
const setUp = async () => {
  const sam = await addPerson();
  return { sam, requestKey: randomUUID() };
};

describe("a new issue that is sent again", () => {
  it("is made once, and the repeat gets it", async () => {
    const { sam, requestKey } = await setUp();
    const first = await addIssue(sam, {}, { requestKey });
    expect(await addIssue(sam, {}, { requestKey })).toEqual(first);
    expect(await countIssues()).toBe(1);
    expect((await activityOf(first.key)).map(({ kind }) => kind)).toEqual(["CREATED"]);
  });

  it("is made once when all tries arrive together, and no number is used up", async () => {
    const { sam, requestKey } = await setUp();
    const before = await addIssue(sam);
    const made = await Promise.all([1, 2, 3, 4].map(() => addIssue(sam, {}, { requestKey })));
    expect(new Set(made.map(({ key }) => key)).size).toBe(1);
    expect(numberOf(made[0]!.key)).toBe(numberOf(before.key) + 1);
    expect(numberOf((await addIssue(sam)).key)).toBe(numberOf(before.key) + 2);
  });

  it("still gets it after someone changed the issue", async () => {
    const { sam, requestKey } = await setUp();
    const { key, version } = await addIssue(sam, {}, { requestKey });
    await updateIssue(sam, key, { version, title: "A better title" });
    expect(await addIssue(sam, {}, { requestKey })).toMatchObject({ key, title: "A better title" });
  });

  it("isn't taken for saved when it says something else by now, and names the first one", async () => {
    const { sam, requestKey } = await setUp();
    const { key } = await addIssue(sam, { title: "First words" }, { requestKey });
    await expect(addIssue(sam, { title: "Better words" }, { requestKey })).rejects.toMatchObject({
      code: "SAVED_BEFORE",
      made: { issueKey: key, commentId: null },
    });
    expect(await countIssues()).toBe(1);
  });

  it("can be sent again after a refusal, with the same key", async () => {
    const { sam, requestKey } = await setUp();
    const wrong = addIssue(sam, { parentKey: "EV-999999" }, { requestKey });
    await expect(wrong).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await addIssue(sam, {}, { requestKey });
    expect(await countIssues()).toBe(1);
  });

  it("has nothing to do with someone else who sends the same key", async () => {
    const { sam, requestKey } = await setUp();
    const lena = await addPerson("Lena Moreau", "lena");
    const his = await addIssue(sam, { title: "His" }, { requestKey });
    const hers = await addIssue(lena, { title: "Hers" }, { requestKey });
    expect([his.title, hers.title]).toEqual(["His", "Hers"]);
    expect(his.key).not.toBe(hers.key);
  });

  it("is two issues with two keys, and also without any", async () => {
    const sam = await addPerson();
    for (const requestKey of [randomUUID(), randomUUID(), undefined, undefined]) {
      await addIssue(sam, {}, { requestKey });
    }
    expect(await countIssues()).toBe(4);
  });

  it("takes only a random key", async () => {
    const { sam } = await setUp();
    await expect(addIssue(sam, {}, { requestKey: "1" })).rejects.toMatchObject({ fields: ["requestKey"] });
    expect(await countIssues()).toBe(0);
  });

  it("keeps an agent to its own rule, whatever key it has", async () => {
    const { sam, requestKey } = await setUp();
    const claude = await addAgent(sam);
    await addIssue(claude, {}, { requestKey });
    await expect(addIssue(claude, {}, { requestKey })).rejects.toMatchObject({ code: "ALREADY_DONE" });
    expect(await withWorkDatabase((db) => db.requestKey.count())).toBe(0);
  });
});

describe("a comment that is sent again", () => {
  const add = (actor: Actor, key: string, body: string, requestKey: string) =>
    addComment(actor, key, { body }, { requestKey });

  it("is added once, also when both tries arrive together", async () => {
    const { sam, requestKey } = await setUp();
    const { key } = await addIssue(sam);
    const added = await Promise.all([1, 2, 3].map(() => add(sam, key, "Ship it", requestKey)));
    expect(new Set(added.map(({ id }) => id)).size).toBe(1);
    expect(await countComments()).toBe(1);
    expect((await activityOf(key)).map(({ kind }) => kind)).toEqual(["CREATED", "COMMENTED"]);
  });

  it("isn't taken for added when it says something else, or is for another issue", async () => {
    const { sam, requestKey } = await setUp();
    const [one, other] = [await addIssue(sam), await addIssue(sam)];
    const { id } = await add(sam, one.key, "Ship it", requestKey);
    const made = { issueKey: one.key, commentId: id };
    await expect(add(sam, one.key, "Ship it on Monday", requestKey)).rejects.toMatchObject({
      code: "SAVED_BEFORE",
      made,
    });
    await expect(add(sam, other.key, "Ship it", requestKey)).rejects.toMatchObject({ code: "SAVED_BEFORE", made });
    await editComment(sam, id, { version: 1, body: "Ship it on Monday" });
    expect(await add(sam, one.key, "Ship it", requestKey)).toMatchObject({ id, body: "Ship it on Monday" });
    expect(await countComments()).toBe(1);
  });

  it("is added again after it was deleted", async () => {
    const { sam, requestKey } = await setUp();
    const { key } = await addIssue(sam);
    const first = await add(sam, key, "Ship it", requestKey);
    await deleteComment(sam, first.id, { version: 1 });
    const second = await add(sam, key, "Ship it", requestKey);
    expect(second).toMatchObject({ body: "Ship it" });
    expect(second.id).not.toBe(first.id);
  });
});

describe("an agent that is connected again with the same form", () => {
  const input = { agent: "CLAUDE", label: "Laptop", canWrite: false, days: 30 } as const;

  it("gets the same key and one connection, in whatever order the tries arrive", async () => {
    const { sam, requestKey } = await setUp();
    const made = await Promise.all([1, 2, 3].map(() => connect(sam, input, requestKey)));
    const again = await connect(sam, { ...input, label: " Laptop " }, requestKey);
    expect(new Set([...made, again].map(({ key }) => key)).size).toBe(1);
    expect(await connections()).toHaveLength(1);
    expect(await findAgent(again.key)).toMatchObject({ actor: { canWrite: false, connectionId: again.id } });
  });

  it.each([{ canWrite: true }, { label: "Desktop" }, { days: 90 as const }, { agent: "CURSOR" as const }])(
    "never shows the key for another wish: %j",
    async (change) => {
      const { sam, requestKey } = await setUp();
      const { id } = await connect(sam, input, requestKey);
      const again = connectAgent(sam, { ...input, ...change }, { requestKey });
      await expect(again).rejects.toMatchObject({ code: "ALREADY_CONNECTED" });
      expect(await connections()).toMatchObject([{ id, label: "Laptop", canWrite: false }]);
    },
  );

  it("never shows a key again that was used or stopped", async () => {
    const { sam } = await setUp();
    const [used, stopped] = [randomUUID(), randomUUID()];
    await findAgent((await connect(sam, input, used)).key);
    await revokeAgent(sam, (await connect(sam, input, stopped)).id);
    for (const requestKey of [used, stopped]) {
      await expect(connectAgent(sam, input, { requestKey })).rejects.toMatchObject({ code: "ALREADY_CONNECTED" });
    }
    expect(await connections()).toHaveLength(2);
  });

  it("gives someone else with the same request key another key", async () => {
    const { sam, requestKey } = await setUp();
    const lena = await addPerson("Lena Moreau", "lena");
    const keys = [await connect(sam, input, requestKey), await connect(lena, input, requestKey)];
    expect(keys[0]!.key).not.toBe(keys[1]!.key);
    expect((await findAgent(keys[1]!.key)).personName).toBe("Lena Moreau");
  });

  it("keeps nothing from which the key could be worked out", async () => {
    const { sam, requestKey } = await setUp();
    const { key } = await connect(sam, input, requestKey);
    const stored = JSON.stringify([await connections(), await withWorkDatabase((db) => db.requestKey.findMany())]);
    expect(stored).not.toContain(requestKey);
    expect(stored).not.toContain(key.slice(-64));
  });
});
