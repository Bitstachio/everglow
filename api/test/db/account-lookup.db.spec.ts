/**
 * What a platform moderator finds when they look up an account, against a real
 * Postgres: the search and its filters are only as good as the SQL they become
 * (docs/moderation.md §8). Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 */
import { randomUUID } from "node:crypto";
import { AccessLevel, Prisma, ReportQueue, ReportStatus, ReportTargetType } from "generated/prisma/client";
import { findReportIdsAbout } from "src/moderation/own-case";
import { AccountLookupService } from "src/moderation/platform/account-lookup.service";
import { AccountStatus } from "src/moderation/platform/dto/search-accounts-query.dto";
import { matchingReports } from "src/moderation/platform/platform-report-filters";
import {
  addMember,
  cleanUp,
  createEvent,
  createModerator,
  describeDbSuite,
  newClient,
  quietLogger,
  setRole,
} from "./helpers";

const SUB_PREFIX = "dbtest|accountlookup|";

describeDbSuite("account lookup")("Account lookup (Postgres)", () => {
  const prisma = newClient();
  const service = new AccountLookupService(prisma as never, quietLogger() as never);
  let moderatorId: string;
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
    ({ id: moderatorId } = await createModerator(prisma, SUB_PREFIX));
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

  describe("one account", () => {
    let userId: string;
    let reviewerId: string;
    let otherId: string;
    let closedEventId: string;
    let openEventId: string;
    let bannedEventId: string;

    const eventAt = async (data: Partial<Prisma.EventUncheckedCreateInput>) => {
      const id = await createEvent(prisma, data);
      eventIds.push(id);
      return id;
    };
    const report = (data: Partial<Prisma.ReportUncheckedCreateInput>) => ({
      eventId: openEventId,
      eventTitle: "Db test",
      reporterId: userId,
      targetType: ReportTargetType.MEMBER,
      reportedUserId: otherId,
      reason: "OTHER" as const,
      ...data,
    });
    const closed = (status: ReportStatus) => ({ status, resolvedAt: now });

    beforeAll(async () => {
      userId = await createAccount(`${mark}.one`, 7, { termsAcceptedAt: now });
      reviewerId = await createAccount(`${mark}.mod`, 8);
      await setRole(prisma, reviewerId, "MODERATOR");
      otherId = await createAccount(`${mark}.oth`, 9);
      closedEventId = await eventAt({ title: "Closed", galleryClosedAt: now });
      openEventId = await eventAt({ title: "Open", underReviewAt: now });
      bannedEventId = await eventAt({ title: "Banned" });
      const joined = (eventId: string, accessLevel: AccessLevel, hours: number) =>
        prisma.eventAccess.create({
          data: { userId, eventId, accessLevel, createdAt: new Date(now.getTime() - hours * 3_600_000) },
        });
      await joined(closedEventId, AccessLevel.VIEWER, 2);
      await joined(openEventId, AccessLevel.ORGANIZER, 1);
      await addMember(prisma, openEventId, reviewerId, AccessLevel.PARTICIPANT);
      await prisma.eventBan.create({ data: { eventId: bannedEventId, userId, bannedById: otherId, createdAt: now } });
      await prisma.userBlock.createMany({
        data: [
          { blockerId: userId, blockedId: otherId },
          { blockerId: userId, blockedId: reviewerId },
          { blockerId: otherId, blockedId: userId },
          { blockerId: otherId, blockedId: reviewerId },
        ],
      });
    });

    it("answers with the account's events, roles and bans, last joined first", async () => {
      const account = await service.open(reviewerId, userId);

      expect(account).toMatchObject({
        id: userId,
        username: `${mark}.one`,
        termsAcceptedAt: now,
        eventCount: 2,
        eventBanCount: 1,
        eventBans: [{ eventId: bannedEventId, title: "Banned", bannedAt: now }],
      });
      expect(account.events.items.map(({ joinedAt, ...event }) => [event, joinedAt < now])).toEqual([
        [
          {
            eventId: openEventId,
            title: "Open",
            status: "UNDER_REVIEW",
            galleryState: "OPEN",
            accessLevel: "ORGANIZER",
          },
          true,
        ],
        [
          {
            eventId: closedEventId,
            title: "Closed",
            status: "ACTIVE",
            galleryState: "CLOSED",
            accessLevel: "VIEWER",
          },
          true,
        ],
      ]);
      // Who removed or blocked them is nowhere in it.
      expect(JSON.stringify(account)).not.toContain(otherId);
      expect(JSON.stringify(account)).not.toContain(SUB_PREFIX);
    });

    it("pages through the events", async () => {
      const first = await service.listEvents(reviewerId, userId, { limit: 1 });
      const second = await service.listEvents(reviewerId, userId, { limit: 1, cursor: first.nextCursor! });

      expect([first, second].map((page) => page.items.map(({ eventId }) => eventId))).toEqual([
        [openEventId],
        [closedEventId],
      ]);
      expect(second.nextCursor).toBeNull();
    });

    it("counts reports by how they ended", async () => {
      await prisma.report.createMany({
        data: [
          report({ reporterId: otherId, reportedUserId: userId }),
          report({ reporterId: otherId, reportedUserId: userId, ...closed(ReportStatus.ACTIONED) }),
          report({ reporterId: otherId, reportedUserId: userId, ...closed(ReportStatus.DISMISSED) }),
          report({ reporterId: otherId, reportedUserId: userId, ...closed(ReportStatus.TARGET_GONE) }),
        ],
      });

      const { reportsReceived } = await service.open(reviewerId, userId);

      expect(reportsReceived).toEqual({ total: 4, open: 1, upheld: 1, dismissed: 1 });
    });

    describe("a report about a cover the account set", () => {
      beforeEach(() => prisma.report.deleteMany({ where: { eventId: { in: eventIds } } }));

      const reportCoverIn = async (eventId: string, data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
        const id = randomUUID();
        await prisma.report.create({
          data: report({
            id,
            eventId,
            reporterId: otherId,
            targetType: ReportTargetType.EVENT,
            reportedUserId: null,
            ...data,
          }),
        });
        await prisma.reportEvidence.create({ data: { reportId: id, subjectUserId: userId } });
      };
      /** The number on their page, in the list of accounts, and of the reports the page links to. */
      const receivedAsToldTo = async (callerId: string) => {
        const { reportsReceived } = await service.open(callerId, userId);
        const { items } = await service.search(callerId, { q: userId });
        const listed = await prisma.report.count({
          where: matchingReports(
            { subjectUserId: userId, queue: Object.values(ReportQueue), status: Object.values(ReportStatus) },
            await findReportIdsAbout(prisma, callerId),
          ),
        });
        return [reportsReceived.total, items[0].reportsReceivedCount, listed];
      };

      it("counts as the list of reports counts it, once each", async () => {
        await reportCoverIn(openEventId);
        await reportCoverIn(closedEventId, closed(ReportStatus.ACTIONED));
        // One that names them as well has them as the subject of its evidence too.
        await reportCoverIn(openEventId, { targetType: ReportTargetType.PHOTO, reportedUserId: userId });

        expect(await receivedAsToldTo(reviewerId)).toEqual([3, 3, 3]);
        expect((await service.open(reviewerId, userId)).reportsReceived).toMatchObject({ open: 2, upheld: 1 });
      });

      it("isn't told to a moderator who organizes the event, since it is about them too", async () => {
        const hostedId = await eventAt({ title: "Hosted by the moderator" });
        await addMember(prisma, hostedId, reviewerId, AccessLevel.ORGANIZER);
        await reportCoverIn(hostedId);

        expect(await receivedAsToldTo(reviewerId)).toEqual([0, 0, 0]);
        expect(await receivedAsToldTo(moderatorId)).toEqual([1, 1, 1]);
      });
    });

    it("counts the reports about a moderator who looks themselves up, one about their event too", async () => {
      const received = async () => {
        const { items } = await service.search(reviewerId, { q: reviewerId });
        return [items[0].reportsReceivedCount, (await service.open(reviewerId, reviewerId)).reportsReceived.total];
      };
      const [before] = await received();
      const hostedId = await eventAt({ title: "Hosted by the moderator" });
      await addMember(prisma, hostedId, reviewerId, AccessLevel.ORGANIZER);
      await prisma.report.createMany({
        data: [
          report({ reporterId: otherId, reportedUserId: reviewerId }),
          report({ reporterId: otherId, eventId: hostedId, targetType: ReportTargetType.EVENT, reportedUserId: null }),
        ],
      });

      expect(await received()).toEqual([before + 2, before + 2]);
    });

    it("leaves the reports about the moderator who asks out of those the account filed", async () => {
      const aboutCover = randomUUID();
      const hostedId = await eventAt({ title: "Hosted by the moderator" });
      await addMember(prisma, hostedId, reviewerId, AccessLevel.ORGANIZER);
      await prisma.report.createMany({
        data: [
          report({}),
          report({ reportedUserId: reviewerId }),
          // About an event the moderator organizes, and about a cover they set.
          report({ eventId: hostedId, targetType: ReportTargetType.EVENT, reportedUserId: null }),
          report({ id: aboutCover, targetType: ReportTargetType.EVENT, reportedUserId: null }),
        ],
      });
      await prisma.reportEvidence.create({ data: { reportId: aboutCover, subjectUserId: reviewerId } });

      await expect(service.open(reviewerId, userId)).resolves.toMatchObject({ reportsFiled: { total: 1, open: 1 } });
      await expect(service.open(moderatorId, userId)).resolves.toMatchObject({ reportsFiled: { total: 4, open: 4 } });
    });

    it("never tells a moderator who blocked them, nor that anyone did", async () => {
      await expect(service.open(reviewerId, userId)).resolves.toMatchObject({ blocksMade: 1, blocksReceived: 1 });
      await expect(service.open(moderatorId, userId)).resolves.toMatchObject({ blocksMade: 2 });
      await expect(service.open(reviewerId, reviewerId)).resolves.toMatchObject({ blocksReceived: null });
      await expect(service.open(moderatorId, reviewerId)).resolves.toMatchObject({ blocksReceived: 2 });
    });

    it("answers 404 for an account that is gone", async () => {
      await expect(service.open(reviewerId, randomUUID())).rejects.toMatchObject({ status: 404 });
      await expect(service.listEvents(reviewerId, randomUUID(), {})).rejects.toMatchObject({ status: 404 });
    });
  });
});
