/**
 * Creating an event with a request key, against a real Postgres: the primary
 * key that makes two requests at once one event, which every other suite
 * mocks. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards.
 */
import { randomUUID } from "crypto";
import { PrismaClient } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { ApiException } from "src/common/errors/api.exception";
import { CreateEventDto } from "src/events/dto/create-event.dto";
import { EventsService } from "src/events/events.service";
import { EventPlanService } from "src/plans/event-plan.service";
import { addMember, cleanUp, createEvent, createUser, describeDbSuite, newClient, quietLogger } from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|eventkeys|";

const serviceOn = (client: PrismaClient, logger = quietLogger()) =>
  new EventsService(
    client as never,
    new AbilityFactory(client as never),
    {} as never,
    {} as never,
    new EventPlanService(client as never),
    {} as never,
    { kick: jest.fn() } as never,
    { kick: jest.fn() } as never,
    logger as never,
  );

const failureOf = (request: Promise<unknown>) =>
  request.then(
    () => "succeeded",
    (error: unknown) => (error instanceof ApiException ? (error.getResponse() as { code: string }).code : error),
  );

describeDbSuite("event request keys")("event request keys against Postgres", () => {
  const a = newClient();
  const b = newClient();
  const userIds: string[] = [];

  const newUser = async () => {
    const id = await createUser(a, SUB_PREFIX);
    userIds.push(id);
    return id;
  };

  const details = (overrides: Partial<CreateEventDto> = {}): CreateEventDto => ({
    title: "Garden party",
    date: new Date().toISOString().slice(0, 10),
    timezone: "UTC",
    requestKey: randomUUID(),
    ...overrides,
  });

  const eventsBy = (creatorId: string) => a.event.count({ where: { creatorId } });

  beforeAll(() => Promise.all([a.$connect(), b.$connect()]));

  afterEach(async () => {
    const events = await a.event.findMany({ where: { creatorId: { in: userIds } }, select: { id: true } });
    await cleanUp(
      a,
      events.map(({ id }) => id),
      SUB_PREFIX,
    );
    userIds.length = 0;
  });

  afterAll(() => Promise.all([a.$disconnect(), b.$disconnect()]));

  it("makes one event of the same request sent many times at once, on two API instances", async () => {
    const host = await newUser();
    // One place left under the limit of 2, so a second event could not hide behind a refusal.
    await createEvent(a, { creatorId: host });
    const dto = details();
    const logger = quietLogger();

    const events = await Promise.all(
      Array.from({ length: 6 }, (_, i) => serviceOn(i % 2 ? a : b, logger).create(host, dto)),
    );

    expect(new Set(events.map(({ id }) => id)).size).toBe(1);
    expect(await eventsBy(host)).toBe(2);
    const logged = logger.info.mock.calls.map(([line]: [{ event: string }]) => line.event);
    expect(logged.filter((event) => event === "event.created")).toHaveLength(1);
  });

  it("frees the key when the request that had it was refused", async () => {
    const host = await newUser();
    const full = [await createEvent(a, { creatorId: host }), await createEvent(a, { creatorId: host })];
    const dto = details();

    expect(await failureOf(serviceOn(a).create(host, dto))).toBe("ACTIVE_EVENT_LIMIT_REACHED");
    expect(await a.requestKey.count({ where: { userId: host } })).toBe(0);

    await a.event.delete({ where: { id: full[0] } });
    await expect(serviceOn(a).create(host, dto)).resolves.toMatchObject({ title: dto.title });
  });

  it("gives another person their own event for the same key", async () => {
    const [first, second] = [await newUser(), await newUser()];
    const dto = details();

    const [theirs, mine] = await Promise.all([serviceOn(a).create(first, dto), serviceOn(b).create(second, dto)]);

    expect(mine.id).not.toBe(theirs.id);
    expect(mine.creatorId).toBe(second);
  });

  it("refuses the key with other details, and still answers the first ones after the event was renamed", async () => {
    const host = await newUser();
    const dto = details();
    const { id } = await serviceOn(a).create(host, dto);
    await a.event.update({ where: { id }, data: { title: "Renamed" } });

    expect(await failureOf(serviceOn(a).create(host, { ...dto, title: "Renamed" }))).toBe("EVENT_REQUEST_KEY_USED");
    await expect(serviceOn(a).create(host, dto)).resolves.toMatchObject({ id, title: "Renamed" });
  });

  it("makes no second event once the first was deleted or left", async () => {
    const [host, other] = [await newUser(), await newUser()];
    const [deleted, left] = [details(), details()];

    const gone = await serviceOn(a).create(host, deleted);
    await a.event.delete({ where: { id: gone.id } });
    expect(await failureOf(serviceOn(a).create(host, deleted))).toBe("EVENT_REQUEST_KEY_USED");

    const kept = await serviceOn(a).create(host, left);
    await addMember(a, kept.id, other, "ORGANIZER");
    await serviceOn(a).leaveEvent(kept.id, host);
    expect(await failureOf(serviceOn(a).create(host, left))).toBe("EVENT_REQUEST_KEY_USED");
    expect(await eventsBy(host)).toBe(1);
  });

  it("lets the creator's account be deleted, keys included", async () => {
    const host = await newUser();
    const { id } = await serviceOn(a).create(host, details());

    await a.user.delete({ where: { id: host } });

    expect(await a.requestKey.count({ where: { userId: host } })).toBe(0);
    await a.event.delete({ where: { id } });
  });
});
