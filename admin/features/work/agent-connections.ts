import "server-only";
import { z } from "zod";
import type { Actor } from "@/features/work/access";
import { agentKeyFor, hashAgentKey, isAgentKey, makeAgentKey } from "@/features/work/agent-key";
import { type AgentName, agentNames, CONFIRMATION_HOURS, KEY_DAYS } from "@/features/work/agent-rules";
import { inWorkTransaction, withWorkDatabase } from "@/features/work/database";
import type { Prisma, PrismaClient } from "@/features/work/generated/client";
import { parseInput, storable } from "@/features/work/input";
import { type RequestOptions, requestKeySchema } from "@/features/work/request-keys";
import { WorkError, type WorkErrorCode } from "@/features/work/work-error";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const requirePerson = (actor: Actor) => {
  if (actor.kind !== "PERSON") throw new WorkError("PEOPLE_ONLY");
  return actor.id;
};

/** One member for each kind of agent, whoever it acts for. Two people connecting the first one at once share it. */
const findAgentMember = async (db: PrismaClient, name: string) => {
  const find = () => db.member.findFirst({ where: { kind: "AGENT", name }, select: { id: true } });
  const wanted = name.toLowerCase();
  for (let attempt = 1; ; attempt++) {
    const member = await find();
    if (member) return member.id;
    // A person may have the handle already.
    const handle = attempt === 1 ? wanted : `${wanted}-${attempt}`;
    await db.member.createMany({ data: { kind: "AGENT", name, handle }, skipDuplicates: true });
  }
};

const connectSchema = z.strictObject({
  agent: z.enum(Object.keys(agentNames) as [AgentName, ...AgentName[]]),
  label: z.string().trim().min(1).max(60).refine(storable),
  canWrite: z.boolean(),
  days: z.literal([...KEY_DAYS]),
});

export type ConnectAgentInput = z.input<typeof connectSchema>;

/**
 * Lets an agent act for the person who asks, never for anyone else. The key is in the answer and nowhere after it. The
 * same form sent again gets the same key and makes no second connection, in whatever order the two arrive. Not once
 * somebody has used the key or stopped it, and not when the form says something else by now: nobody may think that the
 * key does what it doesn't.
 */
export const connectAgent = async (actor: Actor, input: ConnectAgentInput, { requestKey }: RequestOptions = {}) => {
  const personId = requirePerson(actor);
  const { agent, label, canWrite, days } = parseInput(connectSchema, input);
  const request = parseInput(z.object({ requestKey: requestKeySchema.optional() }), { requestKey });
  const key = request.requestKey ? agentKeyFor(personId, request.requestKey) : makeAgentKey();

  const { id } = await withWorkDatabase(async (db) => {
    const agentId = await findAgentMember(db, agentNames[agent]);
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + days * DAY);
    const keyHash = hashAgentKey(key);
    const data = { agentId, personId, label, canWrite, createdAt, expiresAt, keyHash };
    const { count } = await db.agentConnection.createMany({ data: [data], skipDuplicates: true });

    const saved = await db.agentConnection.findUniqueOrThrow({ where: { keyHash } });
    const isSame =
      saved.agentId === agentId &&
      saved.label === label &&
      saved.canWrite === canWrite &&
      saved.expiresAt.getTime() - saved.createdAt.getTime() === days * DAY;
    const isUnseen = !saved.lastUsedAt && !saved.revokedAt && saved.expiresAt > createdAt;
    if (!count && !(isSame && isUnseen)) throw new WorkError("ALREADY_CONNECTED");
    return saved;
  });
  return { id, key };
};

/** Your own, or anyone's when you are staff: it is the only way to stop an agent at once. */
export const revokeAgent = async (actor: Actor, id: string) => {
  const memberId = requirePerson(actor);
  if (!z.uuid().safeParse(id).success) throw new WorkError("NOT_FOUND");

  await inWorkTransaction(async (tx) => {
    const { access } = await tx.member.findUniqueOrThrow({ where: { id: memberId }, select: { access: true } });
    const where = access === "WHOLE_DASHBOARD" ? { id } : { id, personId: memberId };
    // Someone may have been first. Then it stays theirs, and it is revoked either way.
    const data = { revokedAt: new Date(), revokedById: memberId };
    await tx.agentConnection.updateMany({ where: { ...where, revokedAt: null }, data });
    if (!(await tx.agentConnection.count({ where }))) throw new WorkError("NOT_FOUND");
  });
};

/** What decides whether a connection still works. */
export const connectionSelect = {
  expiresAt: true,
  revokedAt: true,
  person: { select: { deactivatedAt: true, confirmedAt: true } },
} satisfies Prisma.AgentConnectionSelect;

type ConnectionState = Prisma.AgentConnectionGetPayload<{ select: typeof connectionSelect }>;

/** Why a connection doesn't work, or null when it does. */
export const whyStopped = ({ expiresAt, revokedAt, person }: ConnectionState): WorkErrorCode | null => {
  const now = Date.now();
  if (revokedAt) return "KEY_REVOKED";
  if (expiresAt.getTime() <= now) return "KEY_EXPIRED";
  if (person.deactivatedAt) return "NO_ACCESS";
  const isConfirmed = person.confirmedAt && now - person.confirmedAt.getTime() < CONFIRMATION_HOURS * HOUR;
  return isConfirmed ? null : "NOT_CONFIRMED";
};

/** At most once a minute. The condition is in the query, so that many calls at once write one time. */
const noteUse = async (db: PrismaClient, id: string) => {
  const now = new Date();
  const isOld = [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(now.getTime() - MINUTE) } }];
  await db.agentConnection.updateMany({ where: { id, OR: isOld }, data: { lastUsedAt: now } });
};

/**
 * Who a key belongs to. Refuses a key that doesn't work. When it is the person who may not come in, the key is good and
 * `stopped` says why, so that the agent can pass on what to do. Never let it do anything then.
 */
export const findAgent = async (key: string) => {
  if (!isAgentKey(key)) throw new WorkError("KEY_UNKNOWN");

  return withWorkDatabase(async (db) => {
    const connection = await db.agentConnection.findUnique({
      where: { keyHash: hashAgentKey(key) },
      select: {
        ...connectionSelect,
        id: true,
        agentId: true,
        personId: true,
        canWrite: true,
        person: { select: { ...connectionSelect.person.select, name: true } },
      },
    });
    if (!connection) throw new WorkError("KEY_UNKNOWN");
    const stopped = whyStopped(connection);
    if (stopped === "KEY_REVOKED" || stopped === "KEY_EXPIRED") throw new WorkError(stopped);

    const { id, agentId, personId, canWrite, person } = connection;
    if (!stopped) await noteUse(db, id);

    const actor = {
      kind: "AGENT",
      id: agentId,
      actingForId: personId,
      canWrite,
      connectionId: id,
    } satisfies Actor;
    return { actor, personName: person.name, stopped };
  });
};
