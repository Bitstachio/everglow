import { describe, expect, it } from "vitest";
import type { Actor } from "@/features/work/access";
import { withWorkDatabase } from "@/features/work/database";
import { listActivity } from "@/features/work/list-activity";
import { countIssues, type IssueFilter, listIssues } from "@/features/work/list-issues";
import { addAgent, addIssue, addPerson, addProject, idOf } from "@/features/work/testing/samples";
import { updateIssue } from "@/features/work/update-issue";

const titles = async (actor: Actor, filter: IssueFilter) =>
  (await listIssues(actor, filter)).issues.map(({ title }) => title).toSorted();

/** Reads every page, which must end. */
const readAll = async <T>(read: (cursor: string | null) => Promise<{ items: T[]; nextCursor: string | null }>) => {
  const all: T[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: T[]; nextCursor: string | null } = await read(cursor);
    all.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return all;
};

describe("listIssues", () => {
  it("shows the last updated first", async () => {
    const sam = await addPerson();
    const first = await addIssue(sam, { title: "First" });
    await addIssue(sam, { title: "Second" });
    await updateIssue(sam, first.key, { version: 1, priority: "LOW" });
    expect((await listIssues(sam)).issues.map(({ title }) => title)).toEqual(["First", "Second"]);
  });

  it("pages through every issue once, even when they were updated at the same moment", async () => {
    const sam = await addPerson();
    const made = await Promise.all(Array.from({ length: 7 }, () => addIssue(sam)));
    await withWorkDatabase((db) => db.issue.updateMany({ data: { updatedAt: new Date() } }));

    const seen = await readAll(async (cursor) => {
      const { issues, nextCursor } = await listIssues(sam, { cursor, limit: 3 });
      return { items: issues.map(({ key }) => key), nextCursor };
    });
    expect(seen).toHaveLength(7);
    expect(new Set(seen)).toEqual(new Set(made.map(({ key }) => key)));
  });

  it("has no next page after exactly the last row", async () => {
    const sam = await addPerson();
    await addIssue(sam);
    expect(await listIssues(sam, { limit: 1 })).toMatchObject({ issues: [{}], nextCursor: null });
  });

  it.each(["nonsense", btoa("[]"), btoa('["yesterday","x"]')])("refuses the cursor %s", async (cursor) => {
    const refused = { code: "INVALID_INPUT", fields: ["cursor"] };
    await expect(listIssues(await addPerson(), { cursor })).rejects.toMatchObject(refused);
  });
});

describe("filters", () => {
  const setUp = async () => {
    const sam = await addPerson();
    const claude = await addAgent(sam);
    const project = await addProject();
    const [bug, api, contract] = await Promise.all([
      idOf("issueType", "Bug"),
      idOf("area", "API"),
      idOf("label", "Contract change"),
    ]);
    await addIssue(sam, { title: "Sam's", assigneeId: sam.id, status: "TODO", priority: "HIGH", typeId: bug });
    await addIssue(sam, { title: "Claude's", assigneeId: claude.id, projectId: project, areaId: api });
    await addIssue(sam, { title: "Nobody's", typeId: bug, areaId: api, labelIds: [contract] });
    return { sam, claude, project, bug, api, contract };
  };

  it("narrow by person, project, label, priority and status", async () => {
    const { sam, claude, project, bug, api, contract } = await setUp();
    expect(await titles(sam, { assigneeIds: [claude.id] })).toEqual(["Claude's"]);
    expect(await titles(sam, { assigneeIds: [null] })).toEqual(["Nobody's"]);
    expect(await titles(sam, { assigneeIds: [sam.id, null] })).toEqual(["Nobody's", "Sam's"]);
    expect(await titles(sam, { projectIds: [project] })).toEqual(["Claude's"]);
    expect(await titles(sam, { projectIds: [null] })).toEqual(["Nobody's", "Sam's"]);
    expect(await titles(sam, { typeIds: [bug] })).toEqual(["Nobody's", "Sam's"]);
    expect(await titles(sam, { typeIds: [bug], areaIds: [api] })).toEqual(["Nobody's"]);
    expect(await titles(sam, { labelIds: [contract] })).toEqual(["Nobody's"]);
    expect(await titles(sam, { priorities: ["HIGH", "URGENT"] })).toEqual(["Sam's"]);
    expect(await titles(sam, { statuses: ["TODO"] })).toEqual(["Sam's"]);
  });

  it("mean anything when they are empty", async () => {
    const { sam } = await setUp();
    expect(await titles(sam, { assigneeIds: [], statuses: [], search: " " })).toHaveLength(3);
  });

  it("count each status, with a zero where there is nothing", async () => {
    const { sam, bug } = await setUp();
    const counts = Object.fromEntries(
      (await countIssues(sam, { typeIds: [bug] })).map((row) => [row.status, row.count]),
    );
    expect(counts).toEqual({ BACKLOG: 1, TODO: 1, IN_PROGRESS: 0, IN_REVIEW: 0, DONE: 0, CANCELED: 0, DUPLICATE: 0 });
  });
});

describe("search", () => {
  it("refuses the character Postgres can't take, before Postgres does", async () => {
    const sam = await addPerson();
    await expect(titles(sam, { search: "a\0b" })).rejects.toMatchObject({ code: "INVALID_INPUT", fields: ["search"] });
  });

  it("finds words in the title and the text, in any order and any case", async () => {
    const sam = await addPerson();
    await addIssue(sam, { title: "Retry cover uploads", description: "After a lost connection" });
    await addIssue(sam, { title: "Retry sign-in" });
    expect(await titles(sam, { search: "CONNECTION retry" })).toEqual(["Retry cover uploads"]);
    expect(await titles(sam, { search: "retry" })).toHaveLength(2);
    expect(await titles(sam, { search: "retry nothing" })).toEqual([]);
  });

  it("finds an issue by its key or number, and the ones that name it", async () => {
    const sam = await addPerson();
    const { key } = await addIssue(sam, { title: "The one" });
    await addIssue(sam, { title: "Follows it", description: `After ${key}.` });
    await addIssue(sam, { title: "Another" });
    expect(await titles(sam, { search: key.toLowerCase() })).toEqual(["Follows it", "The one"]);
    expect(await titles(sam, { search: key.slice("EV-".length) })).toContain("The one");
    expect(await titles(sam, { search: key, statuses: ["DONE"] })).toEqual([]);
  });

  it("shows that issue once and first, on whatever page its last change would put it", async () => {
    const sam = await addPerson();
    const { key } = await addIssue(sam, { title: "The one" });
    for (const n of [1, 2, 3, 4]) await addIssue(sam, { title: `${n}`, description: `After ${key}.` });
    const first = await listIssues(sam, { search: key, limit: 2 });
    const second = await listIssues(sam, { search: key, limit: 2, cursor: first.nextCursor });
    const third = await listIssues(sam, { search: key, limit: 2, cursor: second.nextCursor });
    const pages = [first, second, third].map(({ issues }) => issues.map(({ title }) => title));
    expect(pages).toEqual([["The one", "4"], ["3", "2"], ["1"]]);
    expect(third.nextCursor).toBeNull();
  });

  it("looks for the first ten different words, however many there are", async () => {
    const sam = await addPerson();
    const words = Array.from({ length: 11 }, (_, n) => `word${n}x`);
    await addIssue(sam, { title: words.slice(0, 10).join(" ") });
    await addIssue(sam, { title: words.slice(0, 9).join(" ") });
    const found = [words.slice(0, 10).join(" ")];
    expect(await titles(sam, { search: words.join(" ") })).toEqual(found);
    // The same word again takes no place from another.
    expect(await titles(sam, { search: `word0x WORD0X ${words.join(" ")}` })).toEqual(found);
  });

  it("takes %, _ and \\ as they are", async () => {
    const sam = await addPerson();
    await addIssue(sam, { title: "Stuck at 100%" });
    await addIssue(sam, { title: "Rename photo_id" });
    await addIssue(sam, { title: "A back\\slash" });
    expect(await titles(sam, { search: "100%" })).toEqual(["Stuck at 100%"]);
    expect(await titles(sam, { search: "%" })).toEqual(["Stuck at 100%"]);
    expect(await titles(sam, { search: "o_i" })).toEqual(["Rename photo_id"]);
    expect(await titles(sam, { search: "k\\s" })).toEqual(["A back\\slash"]);
  });
});

describe("listActivity", () => {
  it("shows who changed what, newest first, page by page", async () => {
    const sam = await addPerson();
    const claude = await addAgent(sam);
    const { key } = await addIssue(sam);
    await updateIssue(claude, key, { version: 1, title: "A better title", status: "TODO", priority: "LOW" });

    const entries = await readAll(async (cursor) => {
      const { entries: items, nextCursor } = await listActivity(sam, key, { cursor, limit: 2 });
      return { items, nextCursor };
    });
    expect(entries).toMatchObject([
      { kind: "CHANGED", data: { field: "priority", from: "NONE", to: "LOW" }, actor: { name: "Claude" } },
      { kind: "CHANGED", data: { field: "status" }, actingFor: { name: "Sam Reyes" } },
      { kind: "CHANGED", data: { field: "title" } },
      { kind: "CREATED", data: {}, actor: { name: "Sam Reyes" }, actingFor: null },
    ]);
  });

  it("finds nothing for an issue that isn't there", async () => {
    await expect(listActivity(await addPerson(), "EV-999999")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
