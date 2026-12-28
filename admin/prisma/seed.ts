import type { Actor } from "@/features/work/access";
import { connectAgent, type ConnectAgentInput, findAgent, revokeAgent } from "@/features/work/agent-connections";
import { listChoices } from "@/features/work/choices";
import { addComment } from "@/features/work/comments";
import { createIssue, type CreateIssueInput } from "@/features/work/create-issue";
import { withWorkDatabase } from "@/features/work/database";
import type { MemberAccess } from "@/features/work/generated/client";

// Made-up people and issues for your own machine. They are made with the tracker's own functions, so the activity
// is as real as any.

const requireEmptyLocalTracker = async () => {
  const url = process.env.WORK_DATABASE_URL;
  if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
    throw new Error("Sample issues are for your own machine only.");
  }
  const issues = await withWorkDatabase((db) => db.issue.count());
  if (issues) throw new Error("This tracker already has issues, so nothing was added.");
};

const addPerson = async (name: string, handle: string, access: MemberAccess) => {
  const data = { kind: "PERSON", name, handle, access } as const;
  const { id } = await withWorkDatabase((db) => db.member.create({ data }));
  return { kind: "PERSON", id } satisfies Actor;
};

/** Its key is thrown away, so nobody can use it. Make one of your own on the Agents page. */
const connect = async (person: Actor, input: Partial<ConnectAgentInput> = {}) => {
  await withWorkDatabase((db) => db.member.update({ where: { id: person.id }, data: { confirmedAt: new Date() } }));
  const connection = { agent: "CLAUDE", label: "Laptop", canWrite: true, days: 90, ...input } as const;
  const { id, key } = await connectAgent(person, connection);
  return { id, actor: (await findAgent(key)).actor };
};

const seed = async () => {
  await requireEmptyLocalTracker();

  const dana = await addPerson("Dana Okafor", "dana", "WHOLE_DASHBOARD");
  const sam = await addPerson("Sam Reyes", "sam.r", "WHOLE_DASHBOARD");
  const lena = await addPerson("Lena Moreau", "lena", "WORK_ONLY");
  const { actor: claude } = await connect(sam);
  await connect(lena, { agent: "CURSOR", canWrite: false, days: 30 });
  await revokeAgent(dana, (await connect(sam, { label: "Old laptop" })).id);

  const addProject = async (name: string, lead: Actor) =>
    (await withWorkDatabase((db) => db.project.create({ data: { name, leadId: lead.id } }))).id;
  const photoSaving = await addProject("Photo saving", sam);
  const smootherApp = await addProject("Smoother app", dana);
  const frenchVersion = await addProject("French version", lena);

  const { types, areas } = await listChoices(dana);
  const add = (
    actor: Actor,
    title: string,
    type: string,
    area: string,
    more: Omit<CreateIssueInput, "title" | "typeId" | "areaId"> = {},
  ) => {
    const typeId = types.find(({ name }) => name === type)!.id;
    const areaId = areas.find(({ name }) => name === area)!.id;
    return createIssue(actor, { title, typeId, areaId, ...more });
  };

  await add(dana, "Let hosts pin one photo to the top", "Feature", "API + Mobile", { priority: "LOW" });
  await add(dana, "Speed up the event list request", "Improvement", "API", {
    status: "DONE",
    priority: "HIGH",
    assigneeId: claude.id,
    projectId: smootherApp,
  });
  await add(sam, "Remove the old photo preview code", "Chore", "Mobile", { status: "TODO", priority: "LOW" });
  await add(lena, "Translate the reminder notifications to French", "Feature", "Mobile", {
    status: "TODO",
    priority: "MEDIUM",
    assigneeId: lena.id,
    projectId: frenchVersion,
  });
  await add(claude, "Event time is an hour off after the clocks change", "Bug", "API", {
    status: "TODO",
    priority: "URGENT",
    description:
      "## What happens\n\nAn event made in October for 6 PM in November shows 5 PM after the clocks change.\n\n" +
      "## What should happen\n\nThe event keeps the local time the host picked.\n\n" +
      "## Acceptance criteria\n\n- [ ] Fixed\n- [ ] A test covers it\n",
  });

  const saving = await add(dana, "Let people save several photos at once", "Feature", "Mobile", {
    status: "IN_REVIEW",
    priority: "HIGH",
    assigneeId: sam.id,
    projectId: photoSaving,
    description:
      "## Problem\n\nPeople save photos one at a time. After a wedding with 400 photos, that's 400 taps.\n\n" +
      "## Goal\n\nPick several photos in the gallery and save them to the phone in one go.\n\n" +
      "## Acceptance criteria\n\n- [x] The button says how many photos are picked\n- [ ] Saving can be cancelled\n",
  });
  const partOfSaving = { parentKey: saving.key, projectId: photoSaving, priority: "HIGH" } as const;
  await add(sam, "Pick several photos in the gallery", "Feature", "Mobile", {
    ...partOfSaving,
    status: "DONE",
    assigneeId: sam.id,
  });
  const download = await add(sam, "Add a full-size download link for one photo", "Feature", "API", {
    ...partOfSaving,
    status: "IN_PROGRESS",
    assigneeId: claude.id,
  });
  await add(sam, "Save picked photos with progress", "Feature", "Mobile", {
    ...partOfSaving,
    status: "IN_REVIEW",
    assigneeId: sam.id,
    blockedByKeys: [download.key],
  });

  await addComment(dana, saving.key, { body: "Can we cap it at 100 photos for the first version, @sam.r?" });
  await addComment(claude, saving.key, {
    body: `Tested 100 photos on an older phone: 48 seconds, no crash.\n\n${download.key} still needs a cancel button.`,
  });
};

seed().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
