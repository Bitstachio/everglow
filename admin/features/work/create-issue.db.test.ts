import { describe, expect, it } from "vitest";
import { listChoices } from "@/features/work/choices";
import { createIssue } from "@/features/work/create-issue";
import { withWorkDatabase } from "@/features/work/database";
import { getIssue } from "@/features/work/get-issue";
import { activityOf, addAgent, addIssue, addPerson, addProject, idOf } from "@/features/work/testing/samples";

const NOBODY = "00000000-0000-7000-8000-000000000000";
const countIssues = () => withWorkDatabase((db) => db.issue.count());
const numberOf = (key: string) => Number(key.replace("EV-", ""));

describe("createIssue", () => {
  it("can't have a title that shows nothing, whoever writes it into the database", async () => {
    const { key } = await addIssue(await addPerson());
    const write = (title: string) =>
      withWorkDatabase((db) => db.issue.update({ where: { number: numberOf(key) }, data: { title } }));
    for (const title of ["", "  ", "\u200B\u2060", "\u3164"]) await expect(write(title)).rejects.toThrow();
    for (const title of ["x", "修復", "🙂"]) await expect(write(title)).resolves.toMatchObject({ title });
  });

  it("saves everything that was filled in", async () => {
    const sam = await addPerson();
    const issue = await addIssue(sam, {
      title: "  Event time is an hour off  ",
      description: "## What happens\n\n  <b>5 PM</b>, not 6 PM.\n",
      status: "TODO",
      priority: "URGENT",
      assigneeId: sam.id,
      projectId: await addProject("Smoother app"),
      labelIds: [await idOf("label", "Contract change")],
    });

    expect(issue).toMatchObject({
      key: expect.stringMatching(/^EV-\d+$/),
      title: "Event time is an hour off",
      description: "## What happens\n\n  <b>5 PM</b>, not 6 PM.\n",
      status: "TODO",
      priority: "URGENT",
      type: { name: "Feature" },
      area: { name: "Mobile" },
      labels: [{ name: "Contract change" }],
      project: { name: "Smoother app" },
      assignee: { name: "Sam Reyes", kind: "PERSON" },
      createdBy: { handle: "sam.r" },
      createdFor: null,
      version: 1,
    });
    expect(await getIssue(sam, issue.key)).toEqual(issue);
  });

  it("starts in the backlog, with no priority and nobody on it", async () => {
    const issue = await addIssue(await addPerson());
    expect(issue).toMatchObject({
      status: "BACKLOG",
      priority: "NONE",
      description: "",
      assignee: null,
      project: null,
    });
  });

  it("records who made it, and for whom", async () => {
    const sam = await addPerson();
    const claude = await addAgent(sam);
    const byHand = await addIssue(sam);
    const byAgent = await addIssue(claude, { title: "Rotate the backup keys" });

    expect(byAgent).toMatchObject({ createdBy: { name: "Claude", kind: "AGENT" }, createdFor: { name: "Sam Reyes" } });
    expect(await activityOf(byHand.key)).toEqual([{ kind: "CREATED", data: {}, actorId: sam.id, actingForId: null }]);
    expect(await activityOf(byAgent.key)).toEqual([
      { kind: "CREATED", data: {}, actorId: claude.id, actingForId: sam.id },
    ]);
  });

  it("refuses an agent that may only read", async () => {
    const reader = await addAgent(await addPerson(), { canWrite: false });
    await expect(addIssue(reader)).rejects.toMatchObject({ code: "READ_ONLY" });
    expect(await countIssues()).toBe(0);
  });
});

describe("numbers", () => {
  it("are different for issues made at the same moment", async () => {
    const sam = await addPerson();
    const issues = await Promise.all(Array.from({ length: 20 }, () => addIssue(sam)));
    expect(new Set(issues.map((issue) => issue.key)).size).toBe(20);
  });

  it("are never used again, even when the newest issue is gone", async () => {
    const sam = await addPerson();
    const { key } = await addIssue(sam);
    await withWorkDatabase((db) => db.issue.deleteMany());
    expect(numberOf((await addIssue(sam)).key)).toBeGreaterThan(numberOf(key));
  });

  it("can be kept by an import, and go on after them", async () => {
    const sam = await addPerson();
    const { key } = await addIssue(sam);
    const imported = numberOf(key) + 500;
    await withWorkDatabase(async (db) => {
      const { id: _, ...row } = await db.issue.findFirstOrThrow();
      await db.issue.create({ data: { ...row, number: imported } });
      await db.$queryRaw`SELECT setval(pg_get_serial_sequence('"Issue"', 'number'), ${imported}::int)::text`;
    });
    expect((await addIssue(sam)).key).toBe(`EV-${imported + 1}`);
  });
});

describe("what can't be saved", () => {
  it.each([
    ["title", { title: "   " }],
    ["title", { title: "x".repeat(201) }],
    ["title", { title: "a\0b" }],
    ["description", { description: "x".repeat(50_001) }],
    ["typeId", { typeId: NOBODY }],
    ["areaId", { areaId: "Mobile" }],
    ["projectId", { projectId: NOBODY }],
    ["assigneeId", { assigneeId: NOBODY }],
    ["labelIds", { labelIds: [NOBODY] }],
    ["number", { number: 7 }],
  ])("names %s and saves nothing", async (field, input: object) => {
    const sam = await addPerson();
    await expect(addIssue(sam, input)).rejects.toMatchObject({ code: "INVALID_INPUT", fields: [field] });
    expect(await countIssues()).toBe(0);
  });

  it("includes an issue without a type or an area", async () => {
    const sam = await addPerson();
    // What an agent could send, whatever the types say.
    const input = { title: "No labels" } as Parameters<typeof createIssue>[1];
    await expect(createIssue(sam, input)).rejects.toMatchObject({ fields: ["typeId", "areaId"] });
  });

  it("includes a choice that was taken off the list", async () => {
    const sam = await addPerson();
    const former = await addPerson("Lena Moreau", "lena");
    const projectId = await addProject();
    await withWorkDatabase(async (db) => {
      await db.member.update({ where: { id: former.id }, data: { deactivatedAt: new Date() } });
      await db.project.update({ where: { id: projectId }, data: { archivedAt: new Date() } });
    });

    const refused = { code: "INVALID_INPUT", fields: ["projectId", "assigneeId"] };
    await expect(addIssue(sam, { assigneeId: former.id, projectId })).rejects.toMatchObject(refused);
    expect(await listChoices(sam)).toMatchObject({ projects: [], members: [{ handle: "sam.r" }] });
  });
});

describe("getIssue", () => {
  it.each(["EV-999999", "not a key"])("finds nothing for %s", async (key) => {
    await expect(getIssue(await addPerson(), key)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("listChoices", () => {
  it("lists what the team uses, in order", async () => {
    const sam = await addPerson();
    await addAgent(sam);
    const choices = await listChoices(sam);
    expect(choices.types.map(({ name }) => name)).toEqual(["Feature", "Improvement", "Bug", "Chore"]);
    expect(choices.areas.map(({ name }) => name)).toEqual(["API", "Mobile", "API + Mobile", "Infra"]);
    expect(choices.labels.map(({ name }) => name)).toEqual(["Contract change"]);
    expect(choices.statuses).toHaveLength(7);
    expect(choices.members.map(({ name }) => name)).toEqual(["Claude", "Sam Reyes"]);
  });
});
