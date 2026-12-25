import type { Actor } from "@/features/work/access";
import { connectAgent, type ConnectAgentInput, findAgent } from "@/features/work/agent-connections";
import { type CreateIssueInput, createIssue } from "@/features/work/create-issue";
import { withWorkDatabase } from "@/features/work/database";

type Choice = "issueType" | "area" | "label";

/** The id of a type, area or label the migration made. */
export const idOf = (choice: Choice, name: string) =>
  withWorkDatabase(async (db) => {
    const find = { where: { name }, select: { id: true } };
    if (choice === "issueType") return (await db.issueType.findUniqueOrThrow(find)).id;
    if (choice === "area") return (await db.area.findUniqueOrThrow(find)).id;
    return (await db.label.findUniqueOrThrow(find)).id;
  });

export const addPerson = async (name = "Sam Reyes", handle = "sam.r") => {
  const data = { kind: "PERSON", name, handle, access: "WORK_ONLY" } as const;
  const { id } = await withWorkDatabase((db) => db.member.create({ data }));
  return { kind: "PERSON", id } satisfies Actor;
};

/** An agent with a key that works, for a person the API has just let in. */
export const connect = async (person: Actor, input: Partial<ConnectAgentInput> = {}, requestKey?: string) => {
  await withWorkDatabase((db) => db.member.update({ where: { id: person.id }, data: { confirmedAt: new Date() } }));
  const wanted = { agent: "CLAUDE", label: "Laptop", canWrite: true, days: 90, ...input } as const;
  return connectAgent(person, wanted, { requestKey });
};

export const addAgent = async (person: Actor, { canWrite = true } = {}) =>
  (await findAgent((await connect(person, { canWrite })).key)).actor;

export const addProject = async (name = "Photo saving") =>
  (await withWorkDatabase((db) => db.project.create({ data: { name } }))).id;

/** An issue with everything filled in that has to be. */
export const addIssue = async (
  actor: Actor,
  input: Partial<CreateIssueInput> = {},
  options?: Parameters<typeof createIssue>[2],
) => {
  const typeId = await idOf("issueType", "Feature");
  const areaId = await idOf("area", "Mobile");
  return createIssue(actor, { title: "Save several photos", typeId, areaId, ...input }, options);
};

/** The activity as it is stored, oldest first. */
export const activityOf = (key: string) =>
  withWorkDatabase((db) =>
    db.activity.findMany({
      where: { issue: { number: Number(key.slice("EV-".length)) } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { kind: true, data: true, actorId: true, actingForId: true },
    }),
  );
