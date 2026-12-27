import { describe, expect, it } from "vitest";
import type { Actor } from "@/features/work/access";
import { getIssue } from "@/features/work/get-issue";
import { listIssues } from "@/features/work/list-issues";
import { activityOf, addAgent, addIssue, addPerson } from "@/features/work/testing/samples";
import { updateIssue, type UpdateIssueInput } from "@/features/work/update-issue";

/** An edit by someone who has just looked at the issue. */
const edit = async (actor: Actor, key: string, changes: Omit<UpdateIssueInput, "version">) =>
  updateIssue(actor, key, { version: (await getIssue(actor, key)).version, ...changes });

const newsOf = async (key: string) => (await activityOf(key)).slice(1).map(({ kind, data }) => ({ kind, data }));

const refusals = (results: PromiseSettledResult<unknown>[]) =>
  results.flatMap((result) => (result.status === "rejected" ? (result.reason.code ?? result.reason) : []));

const setUp = async () => {
  const sam = await addPerson();
  const parent = await addIssue(sam, { title: "Save several photos" });
  return { sam, parent: parent.key };
};

describe("sub-issues", () => {
  it("show on the parent, and the parent on them", async () => {
    const { sam, parent } = await setUp();
    const child = await addIssue(sam, { title: "Pick photos", parentKey: parent.toLowerCase(), assigneeId: sam.id });
    expect(child.parent).toEqual({ key: parent, title: "Save several photos", status: "BACKLOG" });
    expect((await getIssue(sam, parent)).subIssues).toMatchObject([
      { key: child.key, title: "Pick photos", status: "BACKLOG", assignee: { name: "Sam Reyes" } },
    ]);
  });

  it("count as done in the list, without the ones nobody will do", async () => {
    const { sam, parent } = await setUp();
    for (const status of ["DONE", "TODO", "CANCELED", "DUPLICATE"] as const) {
      await addIssue(sam, { parentKey: parent, status });
    }
    const progress = { done: 1, total: 2 };
    expect((await getIssue(sam, parent)).subIssueProgress).toEqual(progress);
    const { issues } = await listIssues(sam);
    expect(issues.find(({ key }) => key === parent)?.subIssueProgress).toEqual(progress);
    expect(issues.find(({ key }) => key !== parent)?.subIssueProgress).toEqual({ done: 0, total: 0 });
  });

  it("are news on the parent, with who did it", async () => {
    const { sam, parent } = await setUp();
    const claude = await addAgent(sam);
    const { key } = await addIssue(claude, { title: "Pick photos", parentKey: parent });
    await edit(claude, key, { status: "IN_PROGRESS" });
    await edit(claude, key, { status: "DONE" });
    await edit(claude, key, { status: "TODO" });
    await edit(claude, key, { parentKey: null });

    const data = { key, title: "Pick photos" };
    expect(await newsOf(parent)).toEqual([
      { kind: "SUB_ISSUE_ADDED", data },
      { kind: "SUB_ISSUE_CLOSED", data },
      { kind: "SUB_ISSUE_REOPENED", data },
      { kind: "SUB_ISSUE_REMOVED", data },
    ]);
    expect((await activityOf(parent)).at(-1)).toMatchObject({ actorId: claude.id, actingForId: sam.id });
    expect((await newsOf(key)).at(-1)).toEqual({
      kind: "CHANGED",
      data: { field: "parent", from: { key: parent, title: "Save several photos" }, to: null },
    });
  });
});

describe("closing", () => {
  it.each(["DONE", "CANCELED", "DUPLICATE"] as const)("as %s waits for every sub-issue", async (status) => {
    const { sam, parent } = await setUp();
    const { key } = await addIssue(sam, { parentKey: parent });
    await addIssue(sam, { parentKey: parent, status: "CANCELED" });
    await expect(edit(sam, parent, { status })).rejects.toMatchObject({ code: "OPEN_SUB_ISSUES" });
    expect(await getIssue(sam, parent)).toMatchObject({ status: "BACKLOG", version: 1 });

    await edit(sam, key, { status: "DONE" });
    expect(await edit(sam, parent, { status })).toMatchObject({ status });
  });

  it("keeps open issues from coming under a closed one", async () => {
    const { sam, parent } = await setUp();
    const { key } = await addIssue(sam, { parentKey: parent, status: "DONE" });
    const other = await addIssue(sam);
    await edit(sam, parent, { status: "DONE" });

    const refused = { code: "PARENT_CLOSED" };
    await expect(edit(sam, key, { status: "TODO" })).rejects.toMatchObject(refused);
    await expect(edit(sam, other.key, { parentKey: parent })).rejects.toMatchObject(refused);
    await expect(addIssue(sam, { parentKey: parent })).rejects.toMatchObject(refused);
    await expect(addIssue(sam, { parentKey: parent, status: "DONE" })).resolves.toMatchObject({ status: "DONE" });
  });

  it("can't slip past someone reopening the last sub-issue at the same moment", async () => {
    const { sam, parent } = await setUp();
    const { key } = await addIssue(sam, { parentKey: parent, status: "DONE" });
    for (let round = 0; round < 10; round++) {
      const results = await Promise.allSettled([
        edit(sam, parent, { status: "DONE" }),
        edit(sam, key, { status: "TODO" }),
      ]);
      expect(refusals(results)).toHaveLength(1);
      expect(["OPEN_SUB_ISSUES", "PARENT_CLOSED"]).toContain(refusals(results)[0]);
      await edit(sam, parent, { status: "TODO" });
      await edit(sam, key, { status: "DONE" });
    }
  });
});

describe("blocked by", () => {
  it("lists what an issue waits for, and records the change", async () => {
    const { sam, parent: key } = await setUp();
    const first = await addIssue(sam, { title: "First" });
    const second = await addIssue(sam, { title: "Second" });
    await edit(sam, key, { blockedByKeys: [second.key, first.key, first.key] });
    expect((await getIssue(sam, key)).blockedBy).toMatchObject([
      { key: first.key, status: "BACKLOG" },
      { title: "Second" },
    ]);

    await edit(sam, key, { blockedByKeys: [second.key] });
    const names = { first: { key: first.key, title: "First" }, second: { key: second.key, title: "Second" } };
    expect((await newsOf(key)).map(({ data }) => data)).toEqual([
      { field: "blockedBy", from: [], to: [names.first, names.second] },
      { field: "blockedBy", from: [names.first, names.second], to: [names.second] },
    ]);
  });

  it("informs, and doesn't stop anyone from closing", async () => {
    const { sam, parent: key } = await setUp();
    const blocker = await addIssue(sam);
    const done = await edit(sam, key, { blockedByKeys: [blocker.key], status: "DONE" });
    expect(done).toMatchObject({ status: "DONE", blockedBy: [{ status: "BACKLOG" }] });
  });
});

describe("loops", () => {
  /** Three issues, each waiting for the next one. */
  const chain = async (link: (next: string) => object) => {
    const sam = await addPerson();
    const c = await addIssue(sam);
    const b = await addIssue(sam, link(c.key));
    const a = await addIssue(sam, link(b.key));
    return { sam, a: a.key, b: b.key, c: c.key };
  };

  it.each([
    ["parents", (key: string | undefined) => ({ parentKey: key })],
    ["blockers", (key: string | undefined) => ({ blockedByKeys: key ? [key] : [] })],
  ])("of %s are refused, however long", async (_, link) => {
    const { sam, a, b, c } = await chain(link);
    for (const key of [a, b, c]) {
      await expect(edit(sam, c, link(key))).rejects.toMatchObject({ code: "WOULD_LOOP" });
    }
    expect(await getIssue(sam, c)).toMatchObject({ parent: null, blockedBy: [], version: 1 });
  });

  it("of both kinds together are refused", async () => {
    const { sam, parent } = await setUp();
    const child = await addIssue(sam, { parentKey: parent });
    const refused = { code: "WOULD_LOOP" };
    await expect(edit(sam, child.key, { blockedByKeys: [parent] })).rejects.toMatchObject(refused);
    await expect(addIssue(sam, { parentKey: parent, blockedByKeys: [parent] })).rejects.toMatchObject(refused);
    // Waiting for a sub-issue twice over is no loop.
    await expect(edit(sam, parent, { blockedByKeys: [child.key] })).resolves.toMatchObject({ version: 2 });
  });

  it("can't be made by two people at the same moment", async () => {
    const { sam, parent: a } = await setUp();
    const { key: b } = await addIssue(sam);
    for (let round = 0; round < 10; round++) {
      const results = await Promise.allSettled([
        edit(sam, a, { blockedByKeys: [b] }),
        edit(sam, b, { blockedByKeys: [a] }),
      ]);
      expect(refusals(results)).toEqual(["WOULD_LOOP"]);
      await edit(sam, a, { blockedByKeys: [] });
      await edit(sam, b, { blockedByKeys: [] });
    }
  });
});

describe("keys that can't be used", () => {
  it.each([
    ["parentKey", { parentKey: "EV-999999" }],
    ["parentKey", { parentKey: "not a key" }],
    ["blockedByKeys", { blockedByKeys: ["EV-999999"] }],
    ["blockedByKeys", { blockedByKeys: [""] }],
  ])("are named: %s", async (field, input) => {
    const { sam, parent } = await setUp();
    const refused = { code: "INVALID_INPUT", fields: [field] };
    await expect(addIssue(sam, input)).rejects.toMatchObject(refused);
    await expect(edit(sam, parent, input)).rejects.toMatchObject(refused);
  });
});
