/**
 * Where new accounts come from, against a real Postgres. Runs in CI; opt-in
 * locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * It lives in 2018, where no other suite has accounts.
 */
import { randomUUID } from "crypto";
import { AccessLevel, Prisma } from "generated/prisma/client";
import { GrowthMetricsService } from "src/metrics/growth-metrics.service";
import { cleanUp, createEvent, createUser, describeDbSuite, newClient } from "./helpers";

const SUB_PREFIX = "dbtest|growth-metrics|";

/** 10 July 2018 in Toronto, four hours behind UTC. */
const DAY = "2018-07-10";
const DAY_START = new Date("2018-07-10T04:00:00.000Z");
const DAY_END = new Date("2018-07-11T04:00:00.000Z");
const NOON = new Date("2018-07-10T16:00:00.000Z");
const LONG_BEFORE = new Date("2018-01-01T12:00:00.000Z");
const justBefore = (date: Date) => new Date(date.getTime() - 1);
const hoursAfter = (hours: number) => new Date(NOON.getTime() + hours * 60 * 60 * 1000);

describeDbSuite("growth metrics")("the growth numbers against Postgres", () => {
  const db = newClient();
  const service = new GrowthMetricsService(db as never);
  const eventIds: string[] = [];
  let hostId: string;

  const newUser = async (data: Prisma.UserUpdateInput = {}) => {
    const id = await createUser(db, SUB_PREFIX);
    await db.user.update({ where: { id }, data: { createdAt: NOON, ...data } });
    return id;
  };

  const newEvent = async (creatorId: string | null) => {
    const eventId = await createEvent(db, { creatorId });
    eventIds.push(eventId);
    return eventId;
  };

  const join = (userId: string, eventId: string, createdAt: Date) =>
    db.eventAccess.create({ data: { userId, eventId, createdAt, accessLevel: AccessLevel.PARTICIPANT } });

  type Membership = { eventId: string; accessLevel: AccessLevel };
  const ownEvent = async (userId: string): Promise<Membership> => ({
    eventId: await newEvent(userId),
    accessLevel: AccessLevel.ORGANIZER,
  });

  /** Joins both, the later one under the id that sorts first, so that only the time says which came first. */
  const joinInOrder = async (userId: string, first: Membership, second: Membership) => {
    const idFrom = (digit: string) => `${digit}${randomUUID().slice(1)}`;
    await db.eventAccess.createMany({
      data: [
        { id: idFrom("f"), userId, ...first, createdAt: hoursAfter(1) },
        { id: idFrom("0"), userId, ...second, createdAt: hoursAfter(2) },
      ],
    });
  };

  const growthOf = (from: string, to = from) => service.growth({ from, to });

  beforeEach(async () => {
    hostId = await newUser({ createdAt: LONG_BEFORE });
  });

  afterEach(() => cleanUp(db, eventIds.splice(0), SUB_PREFIX));

  afterAll(() => db.$disconnect());

  it("goes by the first event an account is in", async () => {
    const theirs = await newEvent(hostId);
    const asGuest = { eventId: theirs, accessLevel: AccessLevel.PARTICIPANT };
    const guest = await newUser();
    await join(guest, theirs, hoursAfter(1));
    const guestThenHost = await newUser();
    await joinInOrder(guestThenHost, asGuest, await ownEvent(guestThenHost));
    // Made the day before: on one day, the two would hide it if both were counted the wrong way round.
    const host = await newUser({ createdAt: hoursAfter(-24) });
    await joinInOrder(host, await ownEvent(host), asGuest);
    await newUser();

    const { firstSteps, previousFirstSteps, days } = await growthOf("2018-07-09", DAY);

    expect(firstSteps).toEqual({ accounts: 4, onboarded: 4, inAnEvent: 3, invited: 2, created: 1, neither: 1 });
    expect(days).toEqual([
      { day: "2018-07-09", invited: 0, created: 1, neither: 0 },
      { day: DAY, invited: 2, created: 0, neither: 1 },
    ]);
    expect(previousFirstSteps.accounts).toBe(0);
  });

  it("counts a guest as invited once whoever invited them is gone", async () => {
    await join(await newUser(), await newEvent(null), hoursAfter(1));

    expect((await growthOf(DAY)).firstSteps).toMatchObject({ invited: 1, created: 0 });
  });

  it("counts someone who has no name yet, and leaves out an account being deleted", async () => {
    await newUser({ details: { delete: true } });
    await newUser({ deletionStartedAt: NOON });

    expect((await growthOf(DAY)).firstSteps).toMatchObject({ accounts: 1, onboarded: 0, neither: 1 });
  });

  it("puts an account on its Toronto day, and the days before the range apart", async () => {
    for (const createdAt of [justBefore(DAY_START), DAY_START, justBefore(DAY_END), DAY_END]) {
      await newUser({ createdAt });
    }

    const { firstSteps, previousFirstSteps } = await growthOf(DAY);
    expect(firstSteps.accounts).toBe(2);
    expect(previousFirstSteps.accounts).toBe(1);

    const { days } = await growthOf("2018-07-08", "2018-07-11");
    expect(days.map(({ day, neither }) => [day, neither])).toEqual([
      ["2018-07-08", 0],
      ["2018-07-09", 1],
      [DAY, 2],
      ["2018-07-11", 1],
    ]);
  });
});
