/**
 * What a platform moderator finds when they look up an account, against a real
 * Postgres: the search and its filters are only as good as the SQL they become
 * (docs/moderation.md §8). Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 */
import { randomUUID } from "node:crypto";
import { AccessLevel, Prisma, ReportStatus, ReportTargetType } from "generated/prisma/client";
import { AccountLookupService } from "src/moderation/platform/account-lookup.service";
import { AccountStatus } from "src/moderation/platform/dto/search-accounts-query.dto";
import { addMember, cleanUp, createEvent, describeDbSuite, newClient, quietLogger } from "./helpers";

const SUB_PREFIX = "dbtest|accountlookup|";

describeDbSuite("account lookup")("Account lookup (Postgres)", () => {
  const prisma = newClient();
  const service = new AccountLookupService(prisma as never, quietLogger() as never);
  const moderatorId = randomUUID();
  const eventIds: string[] = [];
  /** In every username of the suite, so other accounts in the database are never found. */
  const mark = `z${randomUUID().slice(0, 6)}`;
  const now = new Date();

  /** The nth account of the suite: a higher `age` joined earlier. */
  const createAccount = async (username: string | null, age: number, data: Partial<Prisma.UserCreateInput> = {}) => {
    const id = randomUUID();
    await prisma.user.create({
      data: {
        id,
        providerSub: `${SUB_PREFIX}${id}`,
        createdAt: new Date(now.getTime() - age * 60_000),
        ...(username && { details: { create: { username, name: "Db test" } } }),
        ...data,
      },
    });
    return id;
  };

  const found = async (q: string, status?: AccountStatus) =>
    (await service.search(moderatorId, { q, status })).items.map((account) => account.id);

  let active: string;
  let lookalike: string;
  let suspended: string;
  let deleting: string;
  let both: string;
  let notOnboarded: string;

  beforeAll(async () => {
    active = await createAccount(`r_w.${mark}`, 1);
    lookalike = await createAccount(`rxw.${mark}`, 2);
    suspended = await createAccount(`${mark}.sus`, 3, { suspendedAt: now });
    deleting = await createAccount(`${mark}.del`, 4, { deletionStartedAt: now });
    both = await createAccount(`${mark}.both`, 5, { suspendedAt: now, deletionStartedAt: now });
    notOnboarded = await createAccount(null, 6);
  });

  afterAll(async () => {
    await cleanUp(prisma, eventIds, SUB_PREFIX);
    await prisma.$disconnect();
  });

  it("finds a part of a username, in any case and with the @, newest first", async () => {
    const everyone = [active, lookalike, suspended, deleting, both];

    await expect(found(mark)).resolves.toEqual(everyone);
    await expect(found(` ${mark.toUpperCase()} `)).resolves.toEqual(everyone);
    await expect(found(`@${mark}`)).resolves.toEqual(everyone);
  });

  it("reads an underscore as an underscore, and a percent sign as nothing a username has", async () => {
    await expect(found(`r_w.${mark}`)).resolves.toEqual([active]);
    await expect(found(`r%${mark}`)).resolves.toEqual([]);
  });

  it("finds one account by its id, onboarded or not", async () => {
    await expect(found(active)).resolves.toEqual([active]);
    await expect(found(notOnboarded.toUpperCase())).resolves.toEqual([notOnboarded]);
    await expect(found(randomUUID())).resolves.toEqual([]);
  });

  it("filters by status, with an account that is suspended and being deleted under both", async () => {
    await expect(found(mark, "ACTIVE")).resolves.toEqual([active, lookalike]);
    await expect(found(mark, "SUSPENDED")).resolves.toEqual([suspended, both]);
    await expect(found(mark, "DELETING")).resolves.toEqual([deleting, both]);
  });

  it("pages through everyone once, also when an account goes in between", async () => {
    const first = await service.search(moderatorId, { q: mark, limit: 2 });
    expect(first.items.map(({ id }) => id)).toEqual([active, lookalike]);
    await prisma.user.delete({ where: { id: lookalike } });

    const second = await service.search(moderatorId, { q: mark, limit: 3, cursor: first.nextCursor! });

    expect(second.items.map(({ id }) => id)).toEqual([suspended, deleting, both]);
    expect(second.nextCursor).toBeNull();
  });

  it("counts each account's events and the reports about it, whatever their status", async () => {
    for (const accessLevel of [AccessLevel.ORGANIZER, AccessLevel.VIEWER]) {
      const eventId = await createEvent(prisma);
      eventIds.push(eventId);
      await addMember(prisma, eventId, active, accessLevel);
    }
    const about = { eventTitle: "Db test", targetType: ReportTargetType.MEMBER, reason: "OTHER" as const };
    await prisma.report.createMany({
      data: [
        { ...about, eventId: eventIds[0], reporterId: suspended, reportedUserId: active },
        {
          ...about,
          eventId: eventIds[1],
          reporterId: suspended,
          reportedUserId: active,
          status: ReportStatus.DISMISSED,
          resolvedAt: now,
        },
      ],
    });

    const { items } = await service.search(moderatorId, { q: mark });

    const counts = items.map(({ id, eventCount, reportsReceivedCount }) => [id, eventCount, reportsReceivedCount]);
    expect(counts).toContainEqual([active, 2, 2]);
    expect(counts).toContainEqual([suspended, 0, 0]);
  });
});
