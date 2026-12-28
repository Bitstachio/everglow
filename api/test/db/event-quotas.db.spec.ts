/**
 * Event quotas and the last-organizer rule against a real Postgres: the
 * advisory locks and counts every other suite mocks. Two API instances are two
 * PrismaClients with their own pools, and each request runs the real
 * EventsService and EventPlanService. Opt-in, and not in CI:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "crypto";
import { AccessLevel, PrismaClient } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { ApiException } from "src/common/errors/api.exception";
import { EventsService } from "src/events/events.service";
import { EventPlanService } from "src/plans/event-plan.service";

const url = process.env.DB_TEST_DATABASE_URL;
// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|quotas|";
const DAY_MS = 24 * 60 * 60 * 1000;

if (!url) {
  console.warn("Skipped the event quotas suite: set DB_TEST_DATABASE_URL to a migrated Postgres database to run it.");
}
const describeDb = url ? describe : describe.skip;

const newClient = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: url as string }) });
const quietLogger = () => ({
  setContext: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
});

/**
 * A meeting point for two requests: each waits there until the other arrives,
 * or for a second at most, so code that never lets both reach it cannot hang.
 */
const meetingPoint = (timeoutMs = 1000) => {
  let arrived = 0;
  let release!: () => void;
  const everyone = new Promise<void>((resolve) => (release = resolve));
  return async () => {
    arrived += 1;
    if (arrived >= 2) release();
    await Promise.race([everyone, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
  };
};

/**
 * The client with a pause after each membership count (members or
 * organizers), until the other request has counted too: two requests that
 * both count before either writes. A lock taken before the count keeps the
 * second request out, so the first one goes on alone after the pause.
 */
const bothCountFirst = (client: PrismaClient, meet: () => Promise<void>) =>
  client.$extends({
    query: {
      eventAccess: {
        async count({ args, query }) {
          const counted = await query(args);
          await meet();
          return counted;
        },
      },
    },
  });

const serviceOn = (client: PrismaClient, prisma: unknown = client) =>
  new EventsService(
    prisma as never,
    new AbilityFactory(client as never),
    { purgeObjects: jest.fn(() => Promise.resolve()) } as never,
    {} as never,
    new EventPlanService(client as never),
    { countVisibleByUploader: jest.fn(() => Promise.resolve(new Map())) } as never,
    { kick: jest.fn() } as never,
    { kick: jest.fn() } as never,
    quietLogger() as never,
  );

const codeOf = (outcome: PromiseSettledResult<unknown>): string | undefined =>
  outcome.status === "rejected" && outcome.reason instanceof ApiException
    ? (outcome.reason.getResponse() as { code: string }).code
    : undefined;

describeDb("event quotas against Postgres", () => {
  const a = newClient();
  const b = newClient();
  let planId: string;
  let memberLimit: number;

  const createUser = async () => {
    const id = randomUUID();
    await a.user.create({
      data: {
        id,
        providerSub: `${SUB_PREFIX}${id}`,
        termsAcceptedAt: new Date(),
        details: { create: { username: `quotas${id.slice(0, 8)}`, name: "Quotas" } },
      },
    });
    return id;
  };

  /** An event whose gallery opened a day ago and closes in a week. */
  const createEvent = async (creatorId: string, organizerIds: string[] = [creatorId]) => {
    const id = randomUUID();
    await a.event.create({
      data: {
        id,
        title: "Quotas",
        date: new Date(Date.now() - DAY_MS),
        timezone: "UTC",
        creatorId,
        invitationUrl: `dbtest-quotas-${id}`,
        planId,
        galleryWindowDays: 7,
        galleryOpensAt: new Date(Date.now() - DAY_MS),
        galleryClosesAt: new Date(Date.now() + 7 * DAY_MS),
        eventAccesses: {
          create: organizerIds.map((userId) => ({ userId, accessLevel: AccessLevel.ORGANIZER })),
        },
        invites: { create: [{ token: `dbtest-quotas-${id}`, accessLevel: AccessLevel.PARTICIPANT }] },
      },
    });
    return id;
  };

  const organizersOf = (eventId: string) =>
    a.eventAccess.count({ where: { eventId, accessLevel: AccessLevel.ORGANIZER } });

  const cleanUp = async () => {
    const users = await a.user.findMany({ where: { providerSub: { startsWith: SUB_PREFIX } }, select: { id: true } });
    const ids = users.map((user) => user.id);
    await a.event.deleteMany({ where: { creatorId: { in: ids } } });
    await a.user.deleteMany({ where: { id: { in: ids } } });
  };

  beforeAll(async () => {
    await Promise.all([a.$connect(), b.$connect()]);
    const plan = await a.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } });
    planId = plan.id;
    memberLimit = plan.memberLimit as number;
    await cleanUp();
  });

  afterEach(cleanUp);

  afterAll(async () => {
    await cleanUp();
    await Promise.all([a.$disconnect(), b.$disconnect()]);
  });

  it("lets exactly one of two concurrent creates through when the host has one active-event place left", async () => {
    const hostId = await createUser();
    await createEvent(hostId); // the free plan allows 2 active events; this is the first
    const create = { title: "Second", date: new Date().toISOString().slice(0, 10), timezone: "UTC" };

    const outcomes = await Promise.allSettled([
      serviceOn(a).create(hostId, create),
      serviceOn(b).create(hostId, create),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.map(codeOf).filter(Boolean)).toEqual(["ACTIVE_EVENT_LIMIT_REACHED"]);
    expect(await a.event.count({ where: { creatorId: hostId } })).toBe(2);
  });

  it("counts an event its creator has left, but names only one they are still in", async () => {
    const [creatorId, otherId] = await Promise.all([createUser(), createUser()]);
    const leftId = await createEvent(creatorId, [creatorId, otherId]);
    await serviceOn(a).leaveEvent(leftId, creatorId);
    const usage = () => new EventPlanService(a as never).accountUsageFor(creatorId);

    expect(await usage()).toEqual({ activeEvents: 1, nextClosingEvent: null });

    const keptId = await createEvent(creatorId);

    expect(await usage()).toMatchObject({ activeEvents: 2, nextClosingEvent: { id: keptId } });
  });

  it("admits exactly one of two concurrent joins for the last member place", async () => {
    const hostId = await createUser();
    const eventId = await createEvent(hostId);
    // Fill every place but one: the host and memberLimit − 2 participants.
    const fillers = await Promise.all(Array.from({ length: memberLimit - 2 }, () => createUser()));
    await a.eventAccess.createMany({
      data: fillers.map((userId) => ({ userId, eventId, accessLevel: AccessLevel.PARTICIPANT })),
    });
    const [first, second] = await Promise.all([createUser(), createUser()]);
    const token = `dbtest-quotas-${eventId}`;

    const meet = meetingPoint();

    const outcomes = await Promise.allSettled([
      serviceOn(a, bothCountFirst(a, meet)).joinByInvitationUrl(first, token),
      serviceOn(b, bothCountFirst(b, meet)).joinByInvitationUrl(second, token),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.map(codeOf).filter(Boolean)).toEqual(["EVENT_MEMBER_LIMIT_REACHED"]);
    expect(await a.eventAccess.count({ where: { eventId } })).toBe(memberLimit);
  });

  it("lets more people join at once than the API has connections, before it has read any plan", async () => {
    const eventId = await createEvent(await createUser());
    const joiners = await Promise.all(Array.from({ length: 12 }, () => createUser()));
    const justStarted = serviceOn(a);

    const outcomes = await Promise.allSettled(
      joiners.map((joiner) => justStarted.joinByInvitationUrl(joiner, `dbtest-quotas-${eventId}`)),
    );

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(12);
  });

  it.each<[string, (s: EventsService, eventId: string, self: string, other: string) => Promise<unknown>]>([
    ["both leave", (service, eventId, self) => service.leaveEvent(eventId, self)],
    [
      "demote each other",
      (service, eventId, self, other) => service.updateUserAccessLevel(eventId, self, other, AccessLevel.PARTICIPANT),
    ],
    ["remove each other", (service, eventId, self, other) => service.removeUserFromEvent(eventId, self, other)],
  ])("keeps at least one organizer when the last two organizers %s at the same time", async (_, act) => {
    const [first, second] = await Promise.all([createUser(), createUser()]);
    const eventId = await createEvent(first, [first, second]);
    const meet = meetingPoint();

    const outcomes = await Promise.allSettled([
      act(serviceOn(a, bothCountFirst(a, meet)), eventId, first, second),
      act(serviceOn(b, bothCountFirst(b, meet)), eventId, second, first),
    ]);

    expect(await organizersOf(eventId)).toBe(1);
    expect(outcomes.map(codeOf).filter(Boolean)).toEqual(["LAST_ORGANIZER"]);
  });
});
