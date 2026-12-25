import "server-only";
import type { Actor } from "@/features/work/access";
import { connectionSelect, whyStopped } from "@/features/work/agent-connections";
import { withWorkDatabase } from "@/features/work/database";
import type { Prisma, PrismaClient } from "@/features/work/generated/client";
import { parseInput } from "@/features/work/input";
import { formatIssueKey } from "@/features/work/issue-key";
import { type PageInput, pageSchema, readCursor, toPage } from "@/features/work/page";
import { WorkError } from "@/features/work/work-error";

const WEEK = 7 * 24 * 60 * 60 * 1000;

/** Everyone's for staff, who may revoke them all. Someone with access to only the tracker sees their own. */
const visibleTo = async (db: PrismaClient, actor: Actor): Promise<Prisma.AgentConnectionWhereInput> => {
  if (actor.kind !== "PERSON") throw new WorkError("PEOPLE_ONLY");
  const { access } = await db.member.findUniqueOrThrow({ where: { id: actor.id }, select: { access: true } });
  return access === "WHOLE_DASHBOARD" ? {} : { personId: actor.id };
};

type ListConnectionsInput = PageInput & {
  /** The ones that were revoked or expired, instead of the ones that can still be used. */
  hasEnded?: boolean;
};

/** The connected agents, newest first, with how much each changed in the last seven days. */
export const listConnections = async (actor: Actor, { hasEnded = false, ...input }: ListConnectionsInput = {}) => {
  const { cursor, limit } = parseInput(pageSchema, input);
  const after = readCursor(cursor);
  const now = new Date();

  return withWorkDatabase(async (db) => {
    const rows = await db.agentConnection.findMany({
      where: {
        AND: [
          await visibleTo(db, actor),
          hasEnded
            ? { OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: now } }] }
            : { revokedAt: null, expiresAt: { gt: now } },
          after ? { OR: [{ createdAt: { lt: after.at } }, { createdAt: after.at, id: { lt: after.id } }] } : {},
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      select: {
        ...connectionSelect,
        id: true,
        label: true,
        canWrite: true,
        createdAt: true,
        lastUsedAt: true,
        agent: { select: { name: true } },
        person: { select: { ...connectionSelect.person.select, name: true } },
        revokedBy: { select: { name: true } },
      },
    });
    const { page, nextCursor } = toPage(rows, limit, ({ createdAt, id }) => ({ at: createdAt, id }));

    const counts = await db.agentChange.groupBy({
      by: ["connectionId"],
      where: { connectionId: { in: page.map(({ id }) => id) }, createdAt: { gt: new Date(now.getTime() - WEEK) } },
      _count: true,
    });
    const changes = new Map(counts.map(({ connectionId, _count }) => [connectionId, _count]));

    return {
      connections: page.map((connection) => ({
        ...connection,
        stopped: whyStopped(connection),
        weekChanges: changes.get(connection.id) ?? 0,
      })),
      nextCursor,
    };
  });
};

export type Connection = Awaited<ReturnType<typeof listConnections>>["connections"][number];

/** The latest changes by the agents this person sees, newest first. */
export const listAgentChanges = async (actor: Actor, limit: number) =>
  withWorkDatabase(async (db) => {
    const changes = await db.agentChange.findMany({
      where: { connection: await visibleTo(db, actor) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      select: {
        kind: true,
        createdAt: true,
        issue: { select: { number: true } },
        connection: { select: { agent: { select: { name: true } }, person: { select: { name: true } } } },
      },
    });
    return changes.map(({ issue, connection: { agent, person }, ...change }) => ({
      ...change,
      issueKey: formatIssueKey(issue.number),
      agent,
      person,
    }));
  });
