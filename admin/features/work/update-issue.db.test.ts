import { describe, expect, it } from "vitest";
import { withWorkDatabase } from "@/features/work/database";
import { getIssue } from "@/features/work/get-issue";
import { activityOf, addAgent, addIssue, addPerson, addProject, idOf } from "@/features/work/testing/samples";
import { updateIssue } from "@/features/work/update-issue";

/** What was recorded after the issue was made. */
const changesOf = async (key: string) => (await activityOf(key)).slice(1).map(({ data }) => data);

describe("updateIssue", () => {
  it("changes what it is given and nothing else", async () => {
    const sam = await addPerson();
    const issue = await addIssue(sam, { description: "As it was", priority: "HIGH" });
    const updated = await updateIssue(sam, issue.key, { version: 1, status: "IN_PROGRESS" });

    expect(updated).toEqual({ ...issue, status: "IN_PROGRESS", version: 2, updatedAt: expect.any(Date) });
    expect(updated.updatedAt.getTime()).toBeGreaterThan(issue.updatedAt.getTime());
    expect(await getIssue(sam, issue.key)).toEqual(updated);
  });

  it("records every field with its old and new value", async () => {
    const sam = await addPerson();
    const issue = await addIssue(sam, { description: "The old text" });
    const [bug, api, contract, project] = await Promise.all([
      idOf("issueType", "Bug"),
      idOf("area", "API"),
      idOf("label", "Contract change"),
      addProject(),
    ]);
    await updateIssue(sam, issue.key, {
      version: 1,
      title: "A better title",
      description: "The new text",
      status: "TODO",
      priority: "LOW",
      typeId: bug,
      areaId: api,
      projectId: project,
      assigneeId: sam.id,
      labelIds: [contract],
    });

    expect(await changesOf(issue.key)).toEqual([
      { field: "title", from: "Save several photos", to: "A better title" },
      { field: "description", from: "The old text" },
      { field: "status", from: "BACKLOG", to: "TODO" },
      { field: "priority", from: "NONE", to: "LOW" },
      { field: "type", from: issue.type, to: { id: bug, name: "Bug" } },
      { field: "area", from: issue.area, to: { id: api, name: "API" } },
      { field: "project", from: null, to: { id: project, name: "Photo saving" } },
      { field: "assignee", from: null, to: { id: sam.id, name: "Sam Reyes" } },
      { field: "labels", from: [], to: [{ id: contract, name: "Contract change" }] },
    ]);
  });

  it("can empty what may be empty", async () => {
    const sam = await addPerson();
    const labelIds = [await idOf("label", "Contract change")];
    const issue = await addIssue(sam, { assigneeId: sam.id, projectId: await addProject(), labelIds });
    const updated = await updateIssue(sam, issue.key, { version: 1, assigneeId: null, projectId: null, labelIds: [] });
    expect(updated).toMatchObject({ assignee: null, project: null, labels: [] });
  });

  it("does nothing when nothing is different", async () => {
    const sam = await addPerson();
    const issue = await addIssue(sam);
    const same = { version: 1, title: issue.title, typeId: issue.type.id, labelIds: [], assigneeId: null };
    expect(await updateIssue(sam, issue.key, same)).toEqual(issue);
    expect(await changesOf(issue.key)).toEqual([]);
  });

  it("shows an agent's change with the person it was for", async () => {
    const sam = await addPerson();
    const claude = await addAgent(sam);
    const { key } = await addIssue(sam);
    await updateIssue(claude, key, { version: 1, status: "TODO" });
    expect((await activityOf(key)).at(-1)).toMatchObject({ actorId: claude.id, actingForId: sam.id });
  });

  it("keeps a former teammate or an archived project the issue already has", async () => {
    const sam = await addPerson();
    const lena = await addPerson("Lena Moreau", "lena");
    const projectId = await addProject();
    const { key } = await addIssue(sam, { assigneeId: lena.id, projectId });
    await withWorkDatabase(async (db) => {
      await db.member.update({ where: { id: lena.id }, data: { deactivatedAt: new Date() } });
      await db.project.update({ where: { id: projectId }, data: { archivedAt: new Date() } });
    });
    const update = { version: 1, status: "TODO", assigneeId: lena.id, projectId } as const;
    expect(await updateIssue(sam, key, update)).toMatchObject({ status: "TODO", assignee: { name: "Lena Moreau" } });
  });

  it("keeps an archived label while another one is added", async () => {
    const sam = await addPerson();
    const old = await withWorkDatabase((db) => db.label.create({ data: { name: "Old label", position: 9 } }));
    const { key } = await addIssue(sam, { labelIds: [old.id] });
    const other = await addIssue(sam);
    await withWorkDatabase((db) => db.label.update({ where: { id: old.id }, data: { archivedAt: new Date() } }));

    const labelIds = [old.id, await idOf("label", "Contract change")];
    expect((await updateIssue(sam, key, { version: 1, labelIds })).labels).toHaveLength(2);
    await expect(updateIssue(sam, other.key, { version: 1, labelIds })).rejects.toMatchObject({ fields: ["labelIds"] });
  });
});

describe("the same edit again, because its answer got lost", () => {
  it("is saved, whatever the version, and leaves no trace of the repeat", async () => {
    const sam = await addPerson();
    const { key } = await addIssue(sam);
    const edit = { version: 1, title: "New title", description: "New text", blockedByKeys: [] };
    const saved = await updateIssue(sam, key, edit);
    expect(await updateIssue(sam, key, edit)).toEqual(saved);
    expect(await changesOf(key)).toHaveLength(2);
  });

  it("is saved when both arrive together", async () => {
    const sam = await addPerson();
    const { key } = await addIssue(sam);
    const twice = [1, 2].map(() => updateIssue(sam, key, { version: 1, priority: "URGENT" }));
    expect(await Promise.all(twice)).toMatchObject([{ version: 2 }, { version: 2 }]);
    expect(await changesOf(key)).toHaveLength(1);
  });

  it("is saved after someone changed something else, and keeps that", async () => {
    const sam = await addPerson();
    const dana = await addPerson("Dana Okafor", "dana");
    const { key } = await addIssue(sam);
    await updateIssue(sam, key, { version: 1, priority: "URGENT" });
    await updateIssue(dana, key, { version: 2, title: "From Dana" });
    const again = await updateIssue(sam, key, { version: 1, priority: "URGENT" });
    expect(again).toMatchObject({ priority: "URGENT", title: "From Dana", version: 3 });
  });

  it("is refused when someone changed the same value back meanwhile", async () => {
    const sam = await addPerson();
    const dana = await addPerson("Dana Okafor", "dana");
    const { key } = await addIssue(sam, { priority: "LOW" });
    await updateIssue(sam, key, { version: 1, priority: "URGENT" });
    await updateIssue(dana, key, { version: 2, priority: "LOW" });
    const again = updateIssue(sam, key, { version: 1, priority: "URGENT" });
    await expect(again).rejects.toMatchObject({ code: "CHANGED_SINCE" });
  });

  it("is refused when only part of it is already so", async () => {
    const sam = await addPerson();
    const { key } = await addIssue(sam);
    await updateIssue(sam, key, { version: 1, priority: "URGENT" });
    const more = updateIssue(sam, key, { version: 1, priority: "URGENT", title: "More" });
    await expect(more).rejects.toMatchObject({ code: "CHANGED_SINCE" });
  });
});

describe("two people at once", () => {
  it("lets the first save and tells the second, without touching the first one's work", async () => {
    const sam = await addPerson();
    const dana = await addPerson("Dana Okafor", "dana");
    const { key } = await addIssue(sam);

    const results = await Promise.allSettled([
      updateIssue(sam, key, { version: 1, description: "From Sam" }),
      updateIssue(dana, key, { version: 1, description: "From Dana" }),
    ]);
    const saved = results.filter((result) => result.status === "fulfilled");
    const refused = results.filter((result) => result.status === "rejected");
    expect(saved).toHaveLength(1);
    expect(refused).toMatchObject([{ reason: { code: "CHANGED_SINCE" } }]);
    expect(await getIssue(sam, key)).toEqual(saved[0]!.value);
    expect(await changesOf(key)).toHaveLength(1);
  });

  it("counts every edit when each one reads the issue again after a refusal", async () => {
    const sam = await addPerson();
    const { key } = await addIssue(sam, { title: "Letters: " });
    const add = async (letter: string): Promise<unknown> => {
      const { version, title } = await getIssue(sam, key);
      return updateIssue(sam, key, { version, title: `${title}${letter}` }).catch(() => add(letter));
    };
    await Promise.all([..."abcde"].map(add));
    const { title, version } = await getIssue(sam, key);
    expect([[...title.slice(-5)].toSorted().join(""), version]).toEqual(["abcde", 6]);
  });
});

describe("what can't be saved", () => {
  it("changes nothing when the activity can't be saved", async () => {
    const sam = await addPerson();
    const issue = await addIssue(sam);
    const ghost = { kind: "PERSON", id: "00000000-0000-7000-8000-000000000000" } as const;
    await expect(updateIssue(ghost, issue.key, { version: 1, status: "DONE" })).rejects.toThrow();
    expect(await getIssue(sam, issue.key)).toEqual(issue);
  });

  it.each([
    ["title", { title: "" }],
    ["status", { status: "SHIPPED" }],
    ["assigneeId", { assigneeId: "00000000-0000-7000-8000-000000000000" }],
    ["typeId", { typeId: null }],
    ["createdById", { createdById: "someone else" }],
  ])("names %s", async (field, input: object) => {
    const sam = await addPerson();
    const issue = await addIssue(sam);
    const update = updateIssue(sam, issue.key, { version: 1, ...input });
    await expect(update).rejects.toMatchObject({ code: "INVALID_INPUT", fields: [field] });
    expect(await getIssue(sam, issue.key)).toEqual(issue);
  });

  it("includes an issue that isn't there, and an agent that may only read", async () => {
    const sam = await addPerson();
    const reader = await addAgent(sam, { canWrite: false });
    const { key } = await addIssue(sam);
    const update = { version: 1, status: "DONE" } as const;
    await expect(updateIssue(sam, "EV-999999", update)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updateIssue(reader, key, update)).rejects.toMatchObject({ code: "READ_ONLY" });
  });
});
