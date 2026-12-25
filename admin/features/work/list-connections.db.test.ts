import { describe, expect, it } from "vitest";
import type { Actor } from "@/features/work/access";
import { findAgent, revokeAgent } from "@/features/work/agent-connections";
import { addComment } from "@/features/work/comments";
import { withWorkDatabase } from "@/features/work/database";
import type { Prisma } from "@/features/work/generated/client";
import { listAgentChanges, listConnections } from "@/features/work/list-connections";
import { addAgent, addIssue, addPerson, connect } from "@/features/work/testing/samples";

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

const addStaff = async () => {
  const dana = await addPerson("Dana Okafor", "dana");
  await withWorkDatabase((db) => db.member.update({ where: { id: dana.id }, data: { access: "WHOLE_DASHBOARD" } }));
  return dana;
};
const change = (id: string, data: Prisma.AgentConnectionUpdateInput) =>
  withWorkDatabase((db) => db.agentConnection.update({ where: { id }, data }));
const labels = async (actor: Actor, input?: Parameters<typeof listConnections>[1]) =>
  (await listConnections(actor, input)).connections.map(({ label }) => label);

describe("the connected agents", () => {
  it("are everyone's for staff, and only their own for someone with Work Only access", async () => {
    const [dana, sam] = [await addStaff(), await addPerson()];
    await connect(dana, { label: "Dana's" });
    await connect(sam, { label: "Sam's" });
    expect(await labels(dana)).toEqual(["Sam's", "Dana's"]);
    expect(await labels(sam)).toEqual(["Sam's"]);
  });

  it("move to the ended ones when they are revoked or expire, with who revoked them", async () => {
    const [dana, sam] = [await addStaff(), await addPerson()];
    const revoked = await connect(sam, { label: "Revoked" });
    const expired = await connect(sam, { label: "Expired" });
    await connect(sam, { label: "Working" });
    await revokeAgent(dana, revoked.id);
    await change(expired.id, { expiresAt: new Date() });

    expect(await labels(sam)).toEqual(["Working"]);
    const { connections } = await listConnections(sam, { hasEnded: true });
    expect(connections).toMatchObject([
      { label: "Expired", stopped: "KEY_EXPIRED", revokedBy: null },
      { label: "Revoked", stopped: "KEY_REVOKED", revokedBy: { name: "Dana Okafor" } },
    ]);
  });

  it("say when one is paused, or its person lost access", async () => {
    const [dana, sam] = [await addStaff(), await addPerson()];
    await connect(sam);
    const update = (data: Prisma.MemberUpdateInput) =>
      withWorkDatabase((db) => db.member.update({ where: { id: sam.id }, data }));
    const stopped = async () => (await listConnections(dana)).connections[0]?.stopped;
    expect(await stopped()).toBeNull();
    await update({ confirmedAt: daysAgo(4) });
    expect(await stopped()).toBe("NOT_CONFIRMED");
    await update({ deactivatedAt: new Date() });
    expect(await stopped()).toBe("NO_ACCESS");
  });

  it("count the changes of the last seven days, each connection its own", async () => {
    const sam = await addPerson();
    const issue = await addIssue(sam);
    const first = (await findAgent((await connect(sam, { label: "First" })).key)).actor;
    await connect(sam, { label: "Second" });
    for (const body of ["One", "Two", "Three"]) await addComment(first, issue.key, { body });
    await withWorkDatabase(async (db) => {
      const { id } = await db.agentChange.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
      await db.agentChange.update({ where: { id }, data: { createdAt: daysAgo(8) } });
    });
    const { connections } = await listConnections(sam);
    expect(connections.map(({ label, weekChanges }) => [label, weekChanges])).toEqual([
      ["Second", 0],
      ["First", 2],
    ]);
  });

  it("come page by page, and never with the key or its hash", async () => {
    const sam = await addPerson();
    for (const label of ["One", "Two", "Three"]) await connect(sam, { label });
    const first = await listConnections(sam, { limit: 2 });
    const second = await listConnections(sam, { limit: 2, cursor: first.nextCursor });
    expect([...first.connections, ...second.connections].map(({ label }) => label)).toEqual(["Three", "Two", "One"]);
    expect(second.nextCursor).toBeNull();
    expect(JSON.stringify(first)).not.toMatch(/keyHash|everglow_agent_/);
  });

  it("aren't for agents", async () => {
    const claude = await addAgent(await addPerson());
    await expect(listConnections(claude)).rejects.toMatchObject({ code: "PEOPLE_ONLY" });
    await expect(listAgentChanges(claude, 5)).rejects.toMatchObject({ code: "PEOPLE_ONLY" });
  });
});

describe("the latest changes", () => {
  it("name the issue, the agent and its person, newest first, for those who see that agent", async () => {
    const [dana, sam, lena] = [await addStaff(), await addPerson(), await addPerson("Lena Moreau", "lena")];
    const { key } = await addIssue(sam);
    const claude = await addAgent(sam);
    await addComment(claude, key, { body: "Hello" });
    const made = await addIssue(claude, { title: "Rotate the backup keys" });

    const expected = [
      { kind: "CREATED", issueKey: made.key, agent: { name: "Claude" }, person: { name: "Sam Reyes" } },
      { kind: "COMMENTED", issueKey: key },
    ];
    expect(await listAgentChanges(dana, 5)).toMatchObject(expected);
    expect(await listAgentChanges(sam, 1)).toMatchObject([expected[0]]);
    expect(await listAgentChanges(lena, 5)).toEqual([]);
  });
});
