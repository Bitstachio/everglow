/**
 * What reading events costs and returns, against a real Postgres: Home and a
 * single event are built the same way, in a number of queries that does not
 * grow with the list, and none of them reads the members of other events.
 * Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { AccessLevel, PrismaClient, ReportReason, ReportTargetType } from "generated/prisma/client";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { AbilityFactory } from "src/casl/ability.factory";
import { EventCoverService } from "src/events/event-cover.service";
import { EventsController } from "src/events/events.controller";
import { EventsService } from "src/events/events.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { EventPlanService } from "src/plans/event-plan.service";
import {
  addMember,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  dbUrl,
  describeDbSuite,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|responses|";

const describeDb = describeDbSuite("event responses");

describeDb("event responses against Postgres", () => {
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: dbUrl as string }),
    log: [{ emit: "event", level: "query" }],
  });
  let queries: string[] = [];
  client.$on("query", ({ query }) => queries.push(query));

  const eventIds: string[] = [];
  let controller: EventsController;

  const newEvent = async (members: [string, AccessLevel][]): Promise<string> => {
    const eventId = await createEvent(client, { galleryOpensAt: new Date(Date.now() - 60_000) });
    eventIds.push(eventId);
    for (const [userId, accessLevel] of members) await addMember(client, eventId, userId, accessLevel);
    return eventId;
  };

  /** What `read` returned, and the queries it took. */
  const measured = async <T>(read: () => Promise<T>): Promise<{ result: T; queries: string[] }> => {
    queries = [];
    const result = await read();
    return { result, queries };
  };

  beforeAll(() => {
    const visibility = new PhotoVisibilityService(client as never);
    const plans = new EventPlanService(client as never);
    const eventsService = new EventsService(
      client as never,
      new AbilityFactory(client as never),
      {} as never,
      {} as never,
      plans,
      visibility,
      { kick: jest.fn() } as never,
      { kick: jest.fn() } as never,
      quietLogger() as never,
    );
    // No event here has a cover.
    const images = { getDownloadUrl: () => Promise.resolve(null) };
    const covers = new EventCoverService(client as never, eventsService, images as never, quietLogger() as never);
    controller = new EventsController(eventsService, covers, plans, visibility);
  });

  afterAll(async () => {
    await cleanUp(client, eventIds, SUB_PREFIX);
    await client.$disconnect();
  });

  it("gives Home and the single read the same answer, at a cost that does not grow with the list", async () => {
    const [caller, ...others] = await Promise.all(Array.from({ length: 5 }, () => createUser(client, SUB_PREFIX)));
    const user = { id: caller } as AuthenticatedUser;

    // Three members, so two reports hide a photo.
    const small = await newEvent([
      [others[0], AccessLevel.ORGANIZER],
      [others[1], AccessLevel.PARTICIPANT],
      [caller, AccessLevel.VIEWER],
    ]);
    const onlyList = await measured(() => controller.findAll(user));

    // Five members, so it takes three.
    const large = await newEvent([
      [others[0], AccessLevel.ORGANIZER],
      [caller, AccessLevel.PARTICIPANT],
      ...others.slice(1).map((id): [string, AccessLevel] => [id, AccessLevel.PARTICIPANT]),
    ]);
    const hosted = await newEvent([[caller, AccessLevel.ORGANIZER]]);
    // Two photos in each event, and two reports on one of them.
    for (const eventId of [small, large, hosted]) {
      const photoId = await createPhoto(client, eventId, others[0]);
      await createPhoto(client, eventId, others[0]);
      await client.report.createMany({
        data: [others[1], others[2]].map((reporterId) => ({
          reporterId,
          eventId,
          eventTitle: "Db test",
          photoId,
          targetType: ReportTargetType.PHOTO,
          reason: ReportReason.SPAM,
        })),
      });
    }

    const list = await measured(() => controller.findAll(user));

    const seen = new Map(list.result.map((event) => [event.id, event]));
    const summary = [small, large, hosted].map((id) => {
      const event = seen.get(id)!;
      return [event.accessLevel, event.usage.members, event.usage.storageBytes, event.photoCount];
    });
    expect(summary).toEqual([
      [AccessLevel.VIEWER, 3, "2048", 1],
      [AccessLevel.PARTICIPANT, 5, "2048", 2],
      [AccessLevel.ORGANIZER, 1, "2048", 2],
    ]);
    for (const eventId of [small, large, hosted]) {
      const single = await measured(() => controller.findOne(user, eventId));
      expect(single.result).toEqual(seen.get(eventId));
      // Members are counted for the event asked about, once.
      expect(single.queries.filter((sql) => /COUNT\(/i.test(sql) && sql.includes('"EventAccess"'))).toHaveLength(1);
    }

    // Two more at most: the plan is cached by now, and hosted events add their own count and invites.
    expect(list.queries.length).toBeLessThanOrEqual(onlyList.queries.length + 2);
    const memberCounts = list.queries.filter((sql) => /COUNT\(/i.test(sql) && sql.includes('"EventAccess"'));
    expect(memberCounts).toHaveLength(1);
    expect(memberCounts[0]).toMatch(/WHERE "public"\."EventAccess"\."eventId" IN/);
  });
});
