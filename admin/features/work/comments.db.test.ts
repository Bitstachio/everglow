import { describe, expect, it } from "vitest";
import { addComment, deleteComment, editComment, listComments } from "@/features/work/comments";
import { withWorkDatabase } from "@/features/work/database";
import { getIssue } from "@/features/work/get-issue";
import { activityOf, addAgent, addIssue, addPerson } from "@/features/work/testing/samples";
import { updateIssue } from "@/features/work/update-issue";

const kindsOf = async (key: string) => (await activityOf(key)).map(({ kind }) => kind);
const countMentions = () => withWorkDatabase((db) => db.mention.count());

const setUp = async () => {
  const sam = await addPerson();
  const { key } = await addIssue(sam);
  return { sam, key };
};

describe("addComment", () => {
  it("keeps the Markdown as written and records who said it", async () => {
    const { sam, key } = await setUp();
    const claude = await addAgent(sam);
    const body = "  Two photos failed, so I added `Retry`.\n\n- [ ] Cancel\n";
    const comment = await addComment(claude, key, { body });

    expect(comment).toMatchObject({
      body,
      author: { name: "Claude" },
      actingFor: { name: "Sam Reyes" },
      editedAt: null,
    });
    expect((await listComments(sam, key)).comments).toEqual([comment]);
    expect((await activityOf(key)).at(-1)).toEqual({
      kind: "COMMENTED",
      data: { commentId: comment.id },
      actorId: claude.id,
      actingForId: sam.id,
    });
  });

  it("moves the issue up the list without counting as an edit", async () => {
    const { sam, key } = await setUp();
    const before = await getIssue(sam, key);
    await addComment(sam, key, { body: "Ship it small." });
    const after = await getIssue(sam, key);
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    expect(after.version).toBe(before.version);
  });

  it("refuses an empty one, an issue that isn't there, and an agent that may only read", async () => {
    const { sam, key } = await setUp();
    const reader = await addAgent(sam, { canWrite: false });
    await expect(addComment(sam, key, { body: " \n " })).rejects.toMatchObject({ fields: ["body"] });
    await expect(addComment(sam, "EV-999999", { body: "Hi" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(addComment(reader, key, { body: "Hi" })).rejects.toMatchObject({ code: "READ_ONLY" });
    expect(await kindsOf(key)).toEqual(["CREATED"]);
  });
});

describe("listComments", () => {
  it("shows the newest first, page by page", async () => {
    const { sam, key } = await setUp();
    for (const body of ["One", "Two", "Three"]) await addComment(sam, key, { body });
    const first = await listComments(sam, key, { limit: 2 });
    const second = await listComments(sam, key, { limit: 2, cursor: first.nextCursor });
    expect([...first.comments, ...second.comments].map(({ body }) => body)).toEqual(["Three", "Two", "One"]);
    expect(second.nextCursor).toBeNull();
  });
});

describe("editComment", () => {
  it("changes the text and says it was edited", async () => {
    const { sam, key } = await setUp();
    const { id } = await addComment(sam, key, { body: "Cap it at 10" });
    const edited = await editComment(sam, id, { version: 1, body: "Cap it at 100" });
    expect(edited).toMatchObject({ body: "Cap it at 100", version: 2, editedAt: expect.any(Date) });
    expect(await kindsOf(key)).toEqual(["CREATED", "COMMENTED", "COMMENT_EDITED"]);
  });

  it("lets one of two edits at once through", async () => {
    const { sam, key } = await setUp();
    const { id } = await addComment(sam, key, { body: "First" });
    const results = await Promise.allSettled([
      editComment(sam, id, { version: 1, body: "One tab" }),
      editComment(sam, id, { version: 1, body: "Another tab" }),
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "CHANGED_SINCE" } });
  });

  it("is saved again when the answer got lost, without another entry", async () => {
    const { sam, key } = await setUp();
    const { id } = await addComment(sam, key, { body: "First" });
    const edit = { version: 1, body: "Second" };
    const saved = await editComment(sam, id, edit);
    expect(await editComment(sam, id, edit)).toEqual(saved);
    expect(await kindsOf(key)).toEqual(["CREATED", "COMMENTED", "COMMENT_EDITED"]);
  });

  it("is for whoever wrote it, or the person their agent wrote it for", async () => {
    const { sam, key } = await setUp();
    const dana = await addPerson("Dana Okafor", "dana");
    const claude = await addAgent(sam);
    const claudeForDana = await addAgent(dana);
    const bySam = await addComment(sam, key, { body: "From Sam" });
    const byClaude = await addComment(claude, key, { body: "From Claude, for Sam" });
    const edit = { version: 1, body: "Changed" };

    await expect(editComment(dana, bySam.id, edit)).rejects.toMatchObject({ code: "NOT_YOURS" });
    await expect(editComment(claude, bySam.id, edit)).rejects.toMatchObject({ code: "NOT_YOURS" });
    await expect(editComment(claudeForDana, byClaude.id, edit)).rejects.toMatchObject({ code: "NOT_YOURS" });
    await expect(editComment(claude, byClaude.id, edit)).resolves.toMatchObject({ version: 2 });
    await expect(editComment(sam, byClaude.id, { version: 2, body: "Again" })).resolves.toMatchObject({ version: 3 });
  });
});

describe("deleteComment", () => {
  it("takes the text away for good", async () => {
    const { sam, key } = await setUp();
    const { id } = await addComment(sam, key, { body: "A password, by mistake, for @sam.r" });
    await deleteComment(sam, id, { version: 1 });

    expect((await listComments(sam, key)).comments).toEqual([]);
    expect(await kindsOf(key)).toEqual(["CREATED", "COMMENTED", "COMMENT_DELETED"]);
    expect(await countMentions()).toBe(0);
    const stored = await withWorkDatabase((db) => db.comment.findUniqueOrThrow({ where: { id } }));
    expect(stored.body).toBe("");
    await expect(editComment(sam, id, { version: 2, body: "Back" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("is done when it comes again, but never for someone else", async () => {
    const { sam, key } = await setUp();
    const dana = await addPerson("Dana Okafor", "dana");
    const { id } = await addComment(sam, key, { body: "First" });
    await expect(deleteComment(sam, id, { version: 2 })).rejects.toMatchObject({ code: "CHANGED_SINCE" });
    await Promise.all([deleteComment(sam, id, { version: 1 }), deleteComment(sam, id, { version: 1 })]);
    await deleteComment(sam, id, { version: 1 });
    await expect(deleteComment(dana, id, { version: 1 })).rejects.toMatchObject({ code: "NOT_YOURS" });
    expect(await kindsOf(key)).toEqual(["CREATED", "COMMENTED", "COMMENT_DELETED"]);
  });

  it("is never for an agent, even for its own", async () => {
    const { sam, key } = await setUp();
    const claude = await addAgent(sam);
    const { id } = await addComment(claude, key, { body: "Done" });
    await expect(deleteComment(claude, id, { version: 1 })).rejects.toMatchObject({ code: "PEOPLE_ONLY" });
    await expect(deleteComment(sam, "not an id", { version: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("mentions", () => {
  it("come with the comment, and leave out what doesn't exist", async () => {
    const { sam, key } = await setUp();
    const other = await addIssue(sam, { title: "Cancel saving", status: "TODO" });
    const { mentions } = await addComment(sam, key, { body: `@sam.r see ${other.key}, not EV-999999 or @nobody` });
    expect(mentions).toEqual({
      members: [{ id: sam.id, kind: "PERSON", name: "Sam Reyes", handle: "sam.r" }],
      issues: [{ key: other.key, title: "Cancel saving", status: "TODO" }],
    });
  });

  it("follow an edit", async () => {
    const { sam, key } = await setUp();
    await addPerson("Lena Moreau", "lena");
    const { id } = await addComment(sam, key, { body: "@sam.r" });
    const { mentions } = await editComment(sam, id, { version: 1, body: "@lena" });
    expect(mentions.members.map(({ handle }) => handle)).toEqual(["lena"]);
  });

  it("work in a description too, apart from those in comments", async () => {
    const { sam, key } = await setUp();
    await addPerson("Lena Moreau", "lena");
    const issue = await addIssue(sam, { description: `After ${key}, with @lena` });
    await addComment(sam, issue.key, { body: "@sam.r" });
    expect((await getIssue(sam, issue.key)).mentions).toMatchObject({
      members: [{ handle: "lena" }],
      issues: [{ key }],
    });

    const updated = await updateIssue(sam, issue.key, { version: 1, description: "Alone now" });
    expect(updated.mentions).toEqual({ members: [], issues: [] });
    expect((await listComments(sam, issue.key)).comments[0]?.mentions.members).toHaveLength(1);
  });

  it("don't make two people wait for each other when their issues name each other", async () => {
    const { sam, key: a } = await setUp();
    const { key: b } = await addIssue(sam);
    const rounds = Array.from({ length: 10 }, (_, round) => round + 1);
    for (const version of rounds) {
      await Promise.all([
        updateIssue(sam, a, { version, description: `See ${b}, ${version}` }),
        updateIssue(sam, b, { version, description: `See ${a}, ${version}` }),
      ]);
    }
    expect((await getIssue(sam, a)).version).toBe(rounds.length + 1);
  });
});
