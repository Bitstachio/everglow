/**
 * A moderator's lookups while what they list is being deleted (docs/moderation.md
 * §8), against a real Postgres. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 */
import { AccessLevel, PrismaClient, ReportReason, ReportTargetType } from "generated/prisma/client";
import { AccountLookupService } from "src/moderation/platform/account-lookup.service";
import { EventLookupService } from "src/moderation/platform/event-lookup.service";
import { EventPlanService } from "src/plans/event-plan.service";
import {
  createModerator,
  addMember,
  cleanUp,
  clientChangedMidRead,
  createEvent,
  createUser,
  describeDbSuite,
  newClient,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|lookupswhiledeleting|";

describeDbSuite("lookups while deleting")("Lookups while what they list is deleted (Postgres)", () => {
  const prisma = newClient();
  let moderatorId: string;
  const eventIds: string[] = [];

  const newEvent = async () => {
    const id = await createEvent(prisma);
    eventIds.push(id);
    return id;
  };

  /** What `read` answers when `remove` runs between the rows `sql` reads and what they belong to. */
  const readWhile = async <T>(
    remove: () => Promise<unknown>,
    sql: RegExp,
    read: (client: PrismaClient) => Promise<T>,
  ): Promise<T> => {
    const removed = jest.fn(remove);
    const client = clientChangedMidRead(sql, removed);
    try {
      return await read(client);
    } finally {
      await client.$disconnect();
      expect(removed).toHaveBeenCalledTimes(1);
    }
  };

  beforeAll(async () => {
    ({ id: moderatorId } = await createModerator(prisma, SUB_PREFIX));
  });

  afterAll(async () => {
    await cleanUp(prisma, eventIds, SUB_PREFIX);
    await prisma.$disconnect();
  });

  describe("an account whose event is deleted", () => {
    let userId: string;
    let keptId: string;
    let goneId: string;

    beforeEach(async () => {
      [userId, keptId, goneId] = [await createUser(prisma, SUB_PREFIX), await newEvent(), await newEvent()];
    });

    const openWhileDeleting = (table: "EventAccess" | "EventBan") =>
      readWhile(
        async () => {
          // Time for whatever is read at the same moment, such as a count that doesn't wait for the list.
          await new Promise((resolve) => setTimeout(resolve, 200));
          await prisma.event.delete({ where: { id: goneId } });
        },
        new RegExp(`^SELECT .*"createdAt".* FROM "public"."${table}"`),
        (client) => new AccountLookupService(client as never, quietLogger() as never).open(moderatorId, userId),
      );

    it("leaves it out of the events", async () => {
      for (const id of [keptId, goneId]) await addMember(prisma, id, userId, AccessLevel.VIEWER);

      const { events } = await openWhileDeleting("EventAccess");

      expect(events.items.map(({ eventId }) => eventId)).toEqual([keptId]);
      expect(events.nextCursor).toBeNull();
    });

    it("leaves it out of the bans and of their number", async () => {
      await prisma.eventBan.createMany({ data: [keptId, goneId].map((eventId) => ({ eventId, userId })) });

      const { eventBans, eventBanCount } = await openWhileDeleting("EventBan");

      expect(eventBans.map(({ eventId }) => eventId)).toEqual([keptId]);
      expect(eventBanCount).toBe(1);
    });
  });

  it("counts the reports an account received without one that is deleted", async () => {
    const userId = await createUser(prisma, SUB_PREFIX);
    const eventId = await newEvent();
    // Only their evidence names the account.
    const newReport = () =>
      prisma.report.create({
        data: {
          eventId,
          eventTitle: "Db test",
          reason: ReportReason.SPAM,
          targetType: ReportTargetType.EVENT,
          evidence: { create: { subjectUserId: userId } },
        },
      });
    await newReport();
    const gone = await newReport();

    const { items } = await readWhile(
      () => prisma.report.delete({ where: { id: gone.id } }),
      /^SELECT .*"subjectUserId".* FROM "public"."ReportEvidence"/,
      (client) => new AccountLookupService(client as never, quietLogger() as never).search(moderatorId, { q: userId }),
    );

    expect(items).toMatchObject([{ id: userId, reportsReceivedCount: 1 }]);
  });

  describe("an event whose member is deleted", () => {
    let eventId: string;
    let keptId: string;
    let goneId: string;

    beforeEach(async () => {
      [eventId, goneId, keptId] = [
        await newEvent(),
        await createUser(prisma, SUB_PREFIX),
        await createUser(prisma, SUB_PREFIX),
      ];
      // The one who goes joined first, so the list of events names them.
      await prisma.eventAccess.createMany({
        data: [goneId, keptId].map((userId, day) => ({
          eventId,
          userId,
          accessLevel: AccessLevel.ORGANIZER,
          createdAt: new Date(Date.UTC(2026, 0, 1 + day)),
        })),
      });
    });

    const lookUpWhileDeleting = <T>(sql: RegExp, read: (lookup: EventLookupService) => Promise<T>) =>
      readWhile(
        () => prisma.user.delete({ where: { id: goneId } }),
        sql,
        (client) =>
          read(new EventLookupService(client as never, new EventPlanService(client as never), quietLogger() as never)),
      );
    const organizersRead = /^SELECT .* FROM "public"."EventAccess" WHERE .*"accessLevel"/;

    it("leaves them out of the members", async () => {
      const { items } = await lookUpWhileDeleting(/^SELECT .* FROM "public"."EventAccess"/, (lookup) =>
        lookup.listMembers(moderatorId, eventId, {}),
      );

      expect(items.map(({ userId }) => userId)).toEqual([keptId]);
    });

    it("leaves them out of the organizers", async () => {
      // The page's own list: the own-case rule reads the organizers at the same moment, by id only.
      const listRead = /^SELECT .*"createdAt".* FROM "public"."EventAccess" WHERE .*"accessLevel"/;
      const { organizers } = await lookUpWhileDeleting(listRead, (lookup) => lookup.open(moderatorId, eventId));

      expect(organizers.map(({ userId }) => userId)).toEqual([keptId]);
    });

    it("names nobody as the organizer in the list of events", async () => {
      const { items } = await lookUpWhileDeleting(organizersRead, (lookup) =>
        lookup.search(moderatorId, { q: eventId }),
      );

      expect(items).toMatchObject([{ id: eventId, organizer: null }]);
    });
  });
});
