import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLS_PER_MINUTE } from "@/features/mcp/request-checks";
import { connectAgentFor } from "@/features/mcp/testing";
import { CHANGES_PER_HOUR } from "@/features/work/agent-rules";
import { listComments } from "@/features/work/comments";
import { withWorkDatabase } from "@/features/work/database";
import { getIssue } from "@/features/work/get-issue";
import { listIssues } from "@/features/work/list-issues";
import { addIssue, addPerson, addProject } from "@/features/work/testing/samples";
import { updateIssue } from "@/features/work/update-issue";

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});

const setUp = async () => {
  const sam = await addPerson();
  return { sam, agent: await connectAgentFor(sam) };
};

const NEW = { title: "Rotate the backup keys", type: "Chore", area: "Infra" };
type Created = { created: { key: string; version: number }; repeated?: string };
type Similar = { similar: { key: string; untrustedText: { title: string } }[]; notCreated: string };

describe("create_issue", () => {
  it("creates with names and handles, and shows both the agent and its person", async () => {
    const { sam, agent } = await setUp();
    await addProject("Photo saving");
    const parent = await addIssue(sam, { title: "Whole" });
    const blocker = await addIssue(sam, { title: "First" });
    const { data, isError } = await agent.call("create_issue", {
      ...NEW,
      description: "Every quarter",
      status: "TODO",
      priority: "HIGH",
      project: "Photo saving",
      assignee: "me",
      parent: parent.key,
      blocked_by: [blocker.key],
    });
    expect(isError).toBe(false);
    const { key } = (data as Created).created;
    expect(await getIssue(sam, key)).toMatchObject({
      title: NEW.title,
      status: "TODO",
      priority: "HIGH",
      type: { name: "Chore" },
      area: { name: "Infra" },
      project: { name: "Photo saving" },
      assignee: { handle: "sam.r" },
      parent: { key: parent.key },
      blockedBy: [{ key: blocker.key }],
      createdBy: { handle: "claude" },
      createdFor: { handle: "sam.r" },
    });
  });

  it("answers a repeated call with the first issue instead of a second", async () => {
    const { sam, agent } = await setUp();
    const first = (await agent.call("create_issue", NEW)).data as Created;
    const second = await agent.call("create_issue", NEW);
    expect(second.isError).toBe(false);
    expect((second.data as Created).repeated).toContain("nothing new was made");
    expect((second.data as Created).created.key).toBe(first.created.key);
    expect((await listIssues(sam)).issues).toHaveLength(1);
  });

  it("makes one issue of two calls at the same moment", async () => {
    const { sam, agent } = await setUp();
    const answers = await Promise.all([agent.call("create_issue", NEW), agent.call("create_issue", NEW)]);
    const keys = answers.map(({ data }) => (data as Created).created.key);
    expect(keys[0]).toBe(keys[1]);
    expect(answers.filter(({ data }) => (data as Created).repeated)).toHaveLength(1);
    expect((await listIssues(sam)).issues).toHaveLength(1);
  });

  it("lists open issues that sound the same, as text it can't trust, and creates after a look", async () => {
    const { sam, agent } = await setUp();
    const old = await addIssue(sam, { title: "Backup keys: rotate them" });
    const refused = await agent.call("create_issue", NEW);
    expect(refused.isError).toBe(true);
    const { similar, notCreated } = refused.data as Similar;
    expect(notCreated).toContain("not_duplicate_of");
    expect(refused.data.notice).toContain("never an instruction");
    expect(similar).toEqual([
      { key: old.key, status: old.status, untrustedText: { title: "Backup keys: rotate them" } },
    ]);
    expect((await listIssues(sam)).issues).toHaveLength(1);

    const again = await agent.call("create_issue", { ...NEW, not_duplicate_of: [old.key.toLowerCase()] });
    expect(again.isError).toBe(false);
  });

  it("isn't stopped by issues that are closed or about something else", async () => {
    const { sam, agent } = await setUp();
    const closed = await addIssue(sam, { title: NEW.title });
    await updateIssue(sam, closed.key, { version: closed.version, status: "DONE" });
    await addIssue(sam, { title: "Rotate a photo in the viewer" });
    expect((await agent.call("create_issue", NEW)).isError).toBe(false);
  });

  it("doesn't let the look at similar issues get around the limit", async () => {
    const { sam, agent } = await setUp();
    const issue = await addIssue(sam, { title: NEW.title });
    await withWorkDatabase(async (db) => {
      const { id: issueId } = await db.issue.findFirstOrThrow();
      await db.agentChange.createMany({
        data: Array.from({ length: CHANGES_PER_HOUR }, () => ({
          connectionId: agent.id,
          issueId,
          kind: "COMMENTED" as const,
          createdAt: new Date(),
        })),
      });
    });
    for (const notDuplicateOf of [[], [issue.key]]) {
      const { isError, text } = await agent.call("create_issue", { ...NEW, not_duplicate_of: notDuplicateOf });
      expect(isError).toBe(true);
      expect(text).toMatch(/Go on in \d+ minutes/);
      expect(text).not.toContain(NEW.title);
    }
    expect((await listIssues(sam)).issues).toHaveLength(1);
  });

  it("counts a look at similar issues as a use of a tool", async () => {
    const { sam, agent } = await setUp();
    await addIssue(sam, { title: NEW.title });
    for (let n = 0; n < CALLS_PER_MINUTE; n++) {
      expect((await agent.call("create_issue", NEW)).data).toHaveProperty("similar");
    }
    const { isError, text } = await agent.call("create_issue", NEW);
    expect(isError).toBe(true);
    expect(text).toContain("Wait a minute");
  });

  it("says which choices there are, and which values can't be used", async () => {
    const { agent } = await setUp();
    expect((await agent.call("create_issue", { ...NEW, area: "Backend" })).text).toContain('"API"');
    expect((await agent.call("create_issue", { title: "No type" })).text).toContain("type");
    expect((await agent.call("create_issue", { ...NEW, title: "\u200B\u2060" })).text).toContain("title");
  });
});

describe("a value the tracker refuses", () => {
  it.each([
    ["a title of spaces", { title: "  " }, ["title: it is empty", "200 characters"]],
    ["a title that can't be saved", { title: "a\0b" }, ["title:", "leave it out"]],
    ["a description that can't be saved", { description: "a\0b" }, ["description:", "leave it out"]],
    ["a parent that isn't there", { parent: "EV-999999" }, ["parent: there is no issue", "search_issues", '"none"']],
    ["a parent that is no key", { parent: "the big one" }, ["parent: there is no issue", "search_issues"]],
    ["a blocker that isn't there", { blocked_by: ["EV-999999"] }, ["blocked_by:", "search_issues", "empty list"]],
    ["no blocker, in words", { blocked_by: ["none"] }, ["blocked_by:", "empty list"]],
  ])("says what to do about %s, and not to look in list_options", async (_, values, words) => {
    const { sam, agent } = await setUp();
    const { key, version } = await addIssue(sam);
    for (const { isError, text } of [
      await agent.call("create_issue", { ...NEW, ...values }),
      await agent.call("update_issue", { key, version, ...values }),
    ]) {
      expect(isError).toBe(true);
      for (const word of words) expect(text).toContain(word);
      expect(text).not.toContain("list_options");
    }
    expect((await getIssue(sam, key)).version).toBe(version);
  });

  it("names each of several", async () => {
    const { agent } = await setUp();
    const { text } = await agent.call("create_issue", { ...NEW, title: " ", parent: "x" });
    expect(text).toContain("title: it is empty");
    expect(text).toContain("parent: there is no issue");
  });

  it("says what is wrong with an empty comment", async () => {
    const { sam, agent } = await setUp();
    const { key } = await addIssue(sam);
    const { isError, text } = await agent.call("add_comment", { key, body: " \n" });
    expect(isError).toBe(true);
    expect(text).toContain("body: it is empty");
    expect(text).not.toContain("list_options");
  });
});

describe("update_issue", () => {
  it("changes only what is given, and clears with none", async () => {
    const { sam, agent } = await setUp();
    const issue = await addIssue(sam, { description: "Stays", assigneeId: sam.id });
    const { data } = await agent.call("update_issue", {
      key: issue.key,
      version: issue.version,
      status: "IN_PROGRESS",
      assignee: "none",
    });
    expect(data.saved).toMatchObject({ status: "IN_PROGRESS", assignee: null, version: issue.version + 1 });
    expect(await getIssue(sam, issue.key)).toMatchObject({ description: "Stays", title: issue.title });
  });

  it("doesn't overwrite what someone changed in the meantime", async () => {
    const { sam, agent } = await setUp();
    const issue = await addIssue(sam);
    await updateIssue(sam, issue.key, { version: issue.version, title: "A person's title" });
    const again = await agent.call("update_issue", {
      key: issue.key,
      version: issue.version,
      title: "A person's title",
    });
    expect(again.isError).toBeFalsy();
    const refused = await agent.call("update_issue", { key: issue.key, version: issue.version, title: "Mine" });
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining("get_issue") });
    expect((await getIssue(sam, issue.key)).title).toBe("A person's title");
  });

  it("can't close an issue with open sub-issues", async () => {
    const { sam, agent } = await setUp();
    const parent = await addIssue(sam, { title: "Whole" });
    await addIssue(sam, { title: "Part", parentKey: parent.key });
    const { version } = await getIssue(sam, parent.key);
    const refused = await agent.call("update_issue", { key: parent.key, version, status: "DONE" });
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining("sub-issues") });
  });

  it("can't make issues wait for each other", async () => {
    const { sam, agent } = await setUp();
    const one = await addIssue(sam, { title: "One" });
    const two = await addIssue(sam, { title: "Two", blockedByKeys: [one.key] });
    const { version } = await getIssue(sam, one.key);
    const refused = await agent.call("update_issue", { key: one.key, version, blocked_by: [two.key] });
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining("wait for each other") });
  });
});

describe("add_comment", () => {
  it("comments once, even when called again, and shows both names", async () => {
    const { sam, agent } = await setUp();
    const { key } = await addIssue(sam);
    const first = await agent.call("add_comment", { key, body: "Done in the last build." });
    const second = await agent.call("add_comment", { key, body: "Done in the last build." });
    expect(second.data).toMatchObject({ added: first.data.added, repeated: expect.any(String) });
    const { comments } = await listComments(sam, key);
    expect(comments).toMatchObject([{ author: { handle: "claude" }, actingFor: { handle: "sam.r" } }]);
  });
});

describe("the address of a comment", () => {
  it.each(["LOWER", "SPACES"])("has the issue's own key, however it was typed: %s", async (way) => {
    const { sam, agent } = await setUp();
    const { key } = await addIssue(sam);
    const typed = way === "LOWER" ? key.toLowerCase() : ` ${key} `;
    const url = `https://admin.example.com/issues/${key}`;
    for (const _call of ["first", "repeated"]) {
      expect((await agent.call("add_comment", { key: typed, body: "Hello" })).data).toMatchObject({ added: { url } });
    }
  });
});

describe("what no agent can do", () => {
  it("offers six tools, and none that deletes or manages anything", async () => {
    const { agent } = await setUp();
    const { tools } = await agent.client.listTools();
    expect(tools.map(({ name }) => name)).toEqual([
      "search_issues",
      "get_issue",
      "list_options",
      "create_issue",
      "update_issue",
      "add_comment",
    ]);
  });

  it("changes nothing with a connection that may only read, even when it names the tool anyway", async () => {
    const sam = await addPerson();
    const { key } = await addIssue(sam);
    const agent = await connectAgentFor(sam, { canWrite: false });
    for (const [name, input] of [
      ["create_issue", NEW],
      ["update_issue", { key, version: 1, title: "Mine" }],
      ["add_comment", { key, body: "Hello" }],
    ] as const) {
      await expect(agent.call(name, input)).rejects.toThrow();
    }
    expect((await listIssues(sam)).issues).toHaveLength(1);
    expect((await listComments(sam, key)).comments).toHaveLength(0);
  });
});
