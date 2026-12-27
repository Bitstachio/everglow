import "server-only";
import { withWorkDatabase } from "@/features/work/database";
import type { Member, PrismaClient } from "@/features/work/generated/client";
import { WorkError } from "@/features/work/work-error";
import type { Staff } from "@/lib/api/admin-me";

/**
 * Who is making a change. Every tracker function takes one, and it only ever comes from a checked sign-in:
 * enterWork() for a person, and findAgent() for an agent. Never build one from what a browser sent.
 */
export type Actor =
  | { kind: "PERSON"; id: string }
  /** An agent always acts for a person, through a connection that may be allowed to read only. */
  | { kind: "AGENT"; id: string; actingForId: string; canWrite: boolean; connectionId: string };

/** Call it first in everything that changes something. */
export const requireWrite = (actor: Actor) => {
  if (actor.kind === "AGENT" && !actor.canWrite) throw new WorkError("READ_ONLY");
};

type SignedIn = {
  /** Auth0's id for the person, from the checked session. */
  subject: string;
  /**
   * What the Everglow API said. Null only when it clearly answered "not staff": an outage or a suspended account
   * must be refused before this.
   */
  staff: Pick<Staff, "name" | "username"> | null;
};

const nameOf = ({ name, username }: NonNullable<SignedIn["staff"]>) => name?.trim() || username || "Staff member";

/** An Everglow username may start or end with a dot, which in "Thanks @sam." would be the end of the sentence. */
const handleFrom = (username: string | null) => username?.replace(/^\.+|\.+$/g, "") || "staff";

/** Two first visits at once, or a handle someone has, add nothing and try again. */
const addStaff = async (db: PrismaClient, subject: string, staff: NonNullable<SignedIn["staff"]>): Promise<Member> => {
  const wanted = handleFrom(staff.username);
  for (let attempt = 1; ; attempt++) {
    const handle = attempt === 1 ? wanted : `${wanted}-${attempt}`;
    await db.member.createMany({
      data: { kind: "PERSON", name: nameOf(staff), handle, access: "WHOLE_DASHBOARD", authSubject: subject },
      skipDuplicates: true,
    });
    const member = await db.member.findUnique({ where: { authSubject: subject } });
    if (member) return member;
  }
};

const enterAsStaff = async (
  db: PrismaClient,
  member: Member | null,
  { subject, staff }: SignedIn & { staff: object },
) => {
  if (!member) return addStaff(db, subject, staff);

  const current = { name: nameOf(staff), access: "WHOLE_DASHBOARD", deactivatedAt: null } as const;
  const isCurrent =
    member.name === current.name && member.access === current.access && member.deactivatedAt === current.deactivatedAt;
  return isCurrent ? member : db.member.update({ where: { id: member.id }, data: current });
};

const enterAsOther = async (db: PrismaClient, member: Member | null) => {
  if (!member || member.deactivatedAt) throw new WorkError("NO_ACCESS");
  if (member.access === "WORK_ONLY") return member;

  // They were staff and no longer are. Nobody chose to let them keep the tracker, so it closes too.
  await db.member.update({ where: { id: member.id }, data: { deactivatedAt: new Date() } });
  throw new WorkError("NO_ACCESS");
};

const HOUR = 60 * 60 * 1000;

/** Remembers that the API let this person in, for their agents. At most once an hour: every page comes through here. */
const confirm = async (db: PrismaClient, { id, confirmedAt }: Member) => {
  const now = new Date();
  if (confirmedAt && now.getTime() - confirmedAt.getTime() < HOUR) return;
  await db.member.update({ where: { id }, data: { confirmedAt: now } });
};

/**
 * Finds the tracker's own record of the person who signed in, or refuses them. Staff come in by their role in the
 * Everglow API and get a record on their first visit. Anyone else needs a record that says WORK_ONLY.
 */
export const enterWork = ({ subject, staff }: SignedIn) =>
  withWorkDatabase(async (db) => {
    const found = await db.member.findUnique({ where: { authSubject: subject } });
    const member = staff ? await enterAsStaff(db, found, { subject, staff }) : await enterAsOther(db, found);
    await confirm(db, member);
    const { id, name, handle, access } = member;
    return { actor: { kind: "PERSON", id } satisfies Actor, name, handle, access };
  });

/** For someone the API clearly refuses. Their agents stop at once, and start again only when they are let in again. */
export const stopAgentsOf = (subject: string) =>
  withWorkDatabase((db) =>
    db.member.updateMany({ where: { authSubject: subject, confirmedAt: { not: null } }, data: { confirmedAt: null } }),
  );
