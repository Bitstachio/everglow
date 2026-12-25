import { describe, expect, it } from "vitest";
import { connectAgent, findAgent, revokeAgent } from "@/features/work/agent-connections";
import { makeAgentKey } from "@/features/work/agent-key";
import { withWorkDatabase } from "@/features/work/database";
import type { Prisma } from "@/features/work/generated/client";
import { addPerson, connect } from "@/features/work/testing/samples";

const HOUR = 60 * 60 * 1000;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR);
const input = { agent: "CLAUDE", label: "Laptop", canWrite: true, days: 90 } as const;

const connections = () => withWorkDatabase((db) => db.agentConnection.findMany());
const change = (id: string, data: Prisma.AgentConnectionUpdateInput) =>
  withWorkDatabase((db) => db.agentConnection.update({ where: { id }, data }));
const changePerson = (id: string, data: Prisma.MemberUpdateInput) =>
  withWorkDatabase((db) => db.member.update({ where: { id }, data }));
const addStaff = async () => {
  const dana = await addPerson("Dana Okafor", "dana");
  await changePerson(dana.id, { access: "WHOLE_DASHBOARD" });
  return dana;
};

describe("connectAgent", () => {
  it("gives a key that acts for the person, and stores only its hash", async () => {
    const sam = await addPerson();
    const { id, key } = await connect(sam, { canWrite: false });
    expect(await findAgent(key)).toMatchObject({
      actor: { kind: "AGENT", actingForId: sam.id, canWrite: false, connectionId: id },
      personName: "Sam Reyes",
      stopped: null,
    });
    expect(JSON.stringify(await connections())).not.toContain(key.slice(-64));
  });

  it("never gives the same key twice, and one member for each kind of agent", async () => {
    const sam = await addPerson();
    const lena = await addPerson("Lena Moreau", "lena");
    const made = await Promise.all([sam, lena, sam, lena, sam].map((person) => connect(person)));
    expect(new Set(made.map(({ key }) => key)).size).toBe(5);
    expect(await withWorkDatabase((db) => db.member.count({ where: { kind: "AGENT" } }))).toBe(1);
  });

  it("works when a person already has the agent's handle", async () => {
    const person = await addPerson("Claude Moreau", "claude");
    const { key } = await connect(person);
    const { actor } = await findAgent(key);
    const agent = await withWorkDatabase((db) => db.member.findUniqueOrThrow({ where: { id: actor.id } }));
    expect(agent).toMatchObject({ kind: "AGENT", name: "Claude", handle: "claude-2" });
  });

  it("is for people, never for an agent", async () => {
    const sam = await addPerson();
    const { actor } = await findAgent((await connect(sam)).key);
    await expect(connectAgent(actor, input)).rejects.toMatchObject({ code: "PEOPLE_ONLY" });
    expect(await connections()).toHaveLength(1);
  });

  it.each([
    ["agent", { agent: "SAM" }],
    ["label", { label: " " }],
    ["label", { label: "x".repeat(61) }],
    ["days", { days: 3650 }],
    ["canWrite", { canWrite: "yes" }],
    ["personId", { personId: "someone else" }],
  ])("refuses a wrong %s", async (field, wrong) => {
    const sam = await addPerson();
    const attempt = connectAgent(sam, { ...input, ...wrong } as never);
    await expect(attempt).rejects.toMatchObject({ code: "INVALID_INPUT", fields: [field] });
  });
});

describe("findAgent", () => {
  it.each([
    ["nothing", () => ""],
    ["a key nobody made", makeAgentKey],
    ["another kind of key", () => "sk-something"],
    ["a key with more after it", () => `${makeAgentKey()}0`],
  ])("refuses %s", async (_name, key) => {
    await connect(await addPerson());
    await expect(findAgent(key())).rejects.toMatchObject({ code: "KEY_UNKNOWN" });
  });

  it("refuses a stored hash used as a key", async () => {
    await connect(await addPerson());
    const [stored] = await connections();
    await expect(findAgent(`everglow_agent_${stored!.keyHash}`)).rejects.toMatchObject({ code: "KEY_UNKNOWN" });
  });

  it("refuses a key from the moment it expires", async () => {
    const { id, key } = await connect(await addPerson());
    await change(id, { expiresAt: new Date(Date.now() + 60_000) });
    await expect(findAgent(key)).resolves.toMatchObject({ stopped: null });
    await change(id, { expiresAt: new Date() });
    await expect(findAgent(key)).rejects.toMatchObject({ code: "KEY_EXPIRED" });
  });

  it("stops when its person wasn't let in for 72 hours, and goes on when they are again", async () => {
    const sam = await addPerson();
    const { key } = await connect(sam);
    await changePerson(sam.id, { confirmedAt: hoursAgo(71.9) });
    expect((await findAgent(key)).stopped).toBeNull();
    await changePerson(sam.id, { confirmedAt: hoursAgo(72) });
    expect((await findAgent(key)).stopped).toBe("NOT_CONFIRMED");
    await changePerson(sam.id, { confirmedAt: null });
    expect((await findAgent(key)).stopped).toBe("NOT_CONFIRMED");
    await changePerson(sam.id, { confirmedAt: new Date() });
    expect((await findAgent(key)).stopped).toBeNull();
  });

  it("stops at once when its person may not come in any more", async () => {
    const sam = await addPerson();
    const { key } = await connect(sam);
    await changePerson(sam.id, { deactivatedAt: new Date() });
    expect((await findAgent(key)).stopped).toBe("NO_ACCESS");
  });

  it("writes when it was last used, at most once a minute", async () => {
    const { id, key } = await connect(await addPerson());
    const lastUsed = async () => (await connections())[0]!.lastUsedAt;
    expect(await lastUsed()).toBeNull();
    await Promise.all([findAgent(key), findAgent(key), findAgent(key)]);
    const first = await lastUsed();
    expect(first).not.toBeNull();
    await findAgent(key);
    expect(await lastUsed()).toEqual(first);

    await change(id, { lastUsedAt: hoursAgo(1) });
    await findAgent(key);
    expect((await lastUsed())!.getTime()).toBeGreaterThanOrEqual(first!.getTime());
  });
});

describe("revokeAgent", () => {
  it("stops a key at once, and keeps who did it first", async () => {
    const sam = await addPerson();
    const dana = await addStaff();
    const { id, key } = await connect(sam);
    await findAgent(key);

    await revokeAgent(sam, id);
    await expect(findAgent(key)).rejects.toMatchObject({ code: "KEY_REVOKED" });
    await revokeAgent(dana, id);
    expect(await connections()).toMatchObject([{ revokedById: sam.id, revokedAt: expect.any(Date) }]);
  });

  it("lets staff stop anyone's agent, and records them", async () => {
    const sam = await addPerson();
    const dana = await addStaff();
    const { id } = await connect(sam);
    await revokeAgent(dana, id);
    expect(await connections()).toMatchObject([{ personId: sam.id, revokedById: dana.id }]);
  });

  it("doesn't tell a Work Only person about someone else's agent", async () => {
    const lena = await addPerson("Lena Moreau", "lena");
    const { id, key } = await connect(await addPerson());
    await expect(revokeAgent(lena, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(findAgent(key)).resolves.toMatchObject({ stopped: null });
    await expect(revokeAgent(lena, "not an id")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("is never for an agent, even for itself", async () => {
    const { id, key } = await connect(await addPerson());
    const { actor } = await findAgent(key);
    await expect(revokeAgent(actor, id)).rejects.toMatchObject({ code: "PEOPLE_ONLY" });
  });
});
