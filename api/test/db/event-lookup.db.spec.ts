/**
 * What a platform moderator finds when they look up an event, against a real
 * Postgres: the search and its filters are only as good as the SQL they become
 * (docs/moderation.md §8). Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 */
import { randomUUID } from "node:crypto";
import { AccessLevel, PhotoStatus, Prisma, ReportStatus, ReportTargetType } from "generated/prisma/client";
import { EVENT_STATUSES } from "src/events/events.constants";
import { SearchEventsQueryDto } from "src/moderation/platform/dto/search-events-query.dto";
import { EventLookupService } from "src/moderation/platform/event-lookup.service";
import { EventPlanService } from "src/plans/event-plan.service";
import { GALLERY_STATES } from "src/plans/plans.constants";
import {
  cleanUp,
  createEvent,
  createModerator,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|eventlookup|";
const DAY_MS = 24 * 60 * 60_000;

describeDbSuite("event lookup")("Event lookup (Postgres)", () => {
  const prisma = newClient();
  const service = new EventLookupService(
    prisma as never,
    new EventPlanService(prisma as never),
    quietLogger() as never,
  );
  let moderatorId: string;
  const eventIds: string[] = [];
  /** In every title of the suite, so other events in the database are never found. */
  const mark = randomUUID().slice(0, 8);
  const now = new Date();
  const inDays = (days: number) => new Date(now.getTime() + days * DAY_MS);

  /** A higher `age` was created earlier. Its gallery is open unless `data` says otherwise. */
  const newEvent = async (title: string, age: number, data: Partial<Prisma.EventUncheckedCreateInput> = {}) => {
    const id = await createEvent(prisma, {
      title: `${title} ${mark}`,
      createdAt: new Date(now.getTime() - age * 60_000),
      galleryOpensAt: inDays(-1),
      galleryClosesAt: inDays(6),
      ...data,
    });
    eventIds.push(id);
    return id;
  };

  const found = async (query: SearchEventsQueryDto) =>
    (await service.search(moderatorId, { q: mark, ...query })).items.map((event) => event.id);

  let open: string;
  let upcoming: string;
  let closed: string;
  let pastItsClose: string;
  let underReview: string;
  let suspended: string;
  let suspendedInReview: string;

  beforeAll(async () => {
    ({ id: moderatorId } = await createModerator(prisma, SUB_PREFIX));
    open = await newEvent("100%_Fun", 1);
    upcoming = await newEvent("Zoë’s 30th", 2, { galleryOpensAt: inDays(3), galleryClosesAt: inDays(9) });
    closed = await newEvent("1000 Fun", 3, { galleryClosesAt: inDays(-1), galleryClosedAt: inDays(-1) });
    // The hourly job hasn't reached it yet, and it is closed all the same.
    pastItsClose = await newEvent("Late", 4, { galleryClosesAt: new Date(now.getTime() - 1000) });
    underReview = await newEvent("Reviewed", 5, { underReviewAt: now });
    suspended = await newEvent("Stopped", 6, { suspendedAt: now, galleryClosesAt: null });
    suspendedInReview = await newEvent("Both", 7, { suspendedAt: now, underReviewAt: now });
  });

  afterAll(async () => {
    await cleanUp(prisma, eventIds, SUB_PREFIX);
    await prisma.$disconnect();
  });

  it("finds a part of a title in any case, newest first", async () => {
    await expect(found({})).resolves.toEqual([
      open,
      upcoming,
      closed,
      pastItsClose,
      underReview,
      suspended,
      suspendedInReview,
    ]);
    await expect(found({ q: ` ZOË’S 30TH ${mark} ` })).resolves.toEqual([upcoming]);
  });

  it("reads % and _ as they are written", async () => {
    await expect(found({ q: `100%_fun ${mark}` })).resolves.toEqual([open]);
  });

  it("finds one event by its id", async () => {
    await expect(found({ q: closed })).resolves.toEqual([closed]);
    await expect(found({ q: randomUUID() })).resolves.toEqual([]);
  });

  it("filters by the status and the gallery state it answers with, and by both", async () => {
    const all = (await service.search(moderatorId, { q: mark })).items;

    for (const status of Object.values(EVENT_STATUSES)) {
      const expected = all.filter((event) => event.status === status).map(({ id }) => id);
      expect(expected).not.toEqual([]);
      await expect(found({ status })).resolves.toEqual(expected);
    }
    for (const galleryState of Object.values(GALLERY_STATES)) {
      const expected = all.filter((event) => event.galleryState === galleryState).map(({ id }) => id);
      expect(expected).not.toEqual([]);
      await expect(found({ galleryState })).resolves.toEqual(expected);
    }
    await expect(found({ status: "SUSPENDED", galleryState: "OPEN" })).resolves.toEqual([suspended, suspendedInReview]);
    await expect(found({ status: "ACTIVE", galleryState: "CLOSED" })).resolves.toEqual([closed, pastItsClose]);
  });

  it("pages through every event once", async () => {
    const first = await service.search(moderatorId, { q: mark, limit: 4 });
    const second = await service.search(moderatorId, { q: mark, limit: 4, cursor: first.nextCursor! });

    expect([...first.items, ...second.items].map(({ id }) => id)).toEqual(await found({}));
    expect(second.nextCursor).toBeNull();
  });

  it("answers with who runs each event, how full it is and its open reports", async () => {
    const [hostId, laterHostId, memberId] = [
      await createUser(prisma, SUB_PREFIX),
      await createUser(prisma, SUB_PREFIX),
      await createUser(prisma, SUB_PREFIX),
    ];
    await prisma.eventAccess.createMany({
      data: [
        { eventId: open, userId: memberId, accessLevel: AccessLevel.PARTICIPANT, createdAt: inDays(-3) },
        { eventId: open, userId: laterHostId, accessLevel: AccessLevel.ORGANIZER, createdAt: inDays(-1) },
        { eventId: open, userId: hostId, accessLevel: AccessLevel.ORGANIZER, createdAt: inDays(-2) },
      ],
    });
    await createPhoto(prisma, open, memberId, { sizeBytes: 1000 });
    await createPhoto(prisma, open, memberId, { sizeBytes: 500, status: PhotoStatus.PENDING });
    await prisma.event.update({ where: { id: open }, data: { bonusStorageBytes: 5n } });
    const plan = await prisma.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } });
    const about = {
      eventId: open,
      eventTitle: "Db test",
      targetType: ReportTargetType.MEMBER,
      reportedUserId: memberId,
      reason: "OTHER" as const,
    };
    await prisma.report.createMany({
      data: [
        { ...about, reporterId: hostId },
        { ...about, reporterId: laterHostId, queue: "PLATFORM" },
        { ...about, reporterId: hostId, status: ReportStatus.DISMISSED, resolvedAt: now },
      ],
    });

    const { items } = await service.search(moderatorId, { q: mark, limit: 2 });

    expect(items[0]).toMatchObject({
      id: open,
      organizer: { userId: hostId, name: "Db test" },
      limits: { members: plan.memberLimit, storageBytes: String(plan.storageLimitBytes! + 5n) },
      usage: { members: 3, storageBytes: "1500" },
      openReportCount: 2,
    });
    expect(items[1]).toMatchObject({
      id: upcoming,
      organizer: null,
      usage: { members: 0, storageBytes: "0" },
      openReportCount: 0,
    });
  });

  describe("one event", () => {
    let eventId: string;
    let hostId: string;
    let leavingId: string;
    let reporterId: string;

    const join = (userId: string, accessLevel: AccessLevel, days: number) =>
      prisma.eventAccess.create({ data: { eventId, userId, accessLevel, createdAt: inDays(days) } });

    beforeAll(async () => {
      eventId = await newEvent("One", 60, {
        date: new Date("2026-04-10T00:00:00.000Z"),
        galleryWindowDays: 7,
        deactivatedAt: now,
        galleryClosesAt: now,
        description: "Bring a dish",
        coverS3Key: `event-covers/${randomUUID()}`,
      });
      [hostId, leavingId, reporterId] = [
        await createUser(prisma, SUB_PREFIX),
        await createUser(prisma, SUB_PREFIX),
        await createUser(prisma, SUB_PREFIX),
      ];
      // The host joined last: made an organizer after the one who started it left.
      await join(leavingId, AccessLevel.PARTICIPANT, -3);
      await join(reporterId, AccessLevel.VIEWER, -2);
      await join(hostId, AccessLevel.ORGANIZER, -1);
      await prisma.user.update({ where: { id: leavingId }, data: { deletionStartedAt: now } });
      await prisma.user.update({ where: { id: hostId }, data: { suspendedAt: now } });
      const about = { eventId, eventTitle: "Db test", reporterId, reason: "OTHER" as const };
      const member = { ...about, targetType: ReportTargetType.MEMBER };
      await prisma.report.createMany({
        data: [
          { ...member, reportedUserId: leavingId },
          { ...member, reportedUserId: hostId, queue: "PLATFORM" },
          { ...about, targetType: ReportTargetType.EVENT, queue: "PLATFORM" },
          { ...member, reportedUserId: hostId, status: ReportStatus.ACTIONED, resolvedAt: now },
        ],
      });
    });

    it("answers with its schedule, its reports by queue, and everyone in it", async () => {
      const event = await service.open(moderatorId, eventId);

      const host = { userId: hostId, accessLevel: "ORGANIZER", joinedAt: inDays(-1), suspendedAt: now };
      expect(event).toMatchObject({
        id: eventId,
        date: "2026-04-10",
        galleryState: "CLOSED",
        galleryWindowDays: 7,
        galleryClosedAt: null,
        deactivatedAt: now,
        openReports: { organizers: 1, platform: 2 },
        usage: { members: 3, storageBytes: "0" },
        organizers: [host],
      });
      // One whose account is being deleted is gone from the app's roster, not from this.
      expect(event.members).toMatchObject({
        items: [
          { userId: leavingId, accessLevel: "PARTICIPANT", joinedAt: inDays(-3), deletionStartedAt: now },
          { userId: reporterId, accessLevel: "VIEWER", suspendedAt: null, deletionStartedAt: null },
          host,
        ],
        nextCursor: null,
      });
      const { invitationUrl, coverS3Key, description } = await prisma.event.findUniqueOrThrow({
        where: { id: eventId },
      });
      for (const hidden of [invitationUrl, coverS3Key, description, SUB_PREFIX]) {
        expect(JSON.stringify(event)).not.toContain(hidden);
      }
    });

    it("pages through the members", async () => {
      const first = await service.listMembers(moderatorId, eventId, { limit: 2 });
      const second = await service.listMembers(moderatorId, eventId, { limit: 2, cursor: first.nextCursor! });

      expect([first, second].map((page) => page.items.map(({ userId }) => userId))).toEqual([
        [leavingId, reporterId],
        [hostId],
      ]);
      expect(second.nextCursor).toBeNull();
    });

    it("answers 404 for an event that is gone", async () => {
      await expect(service.open(moderatorId, randomUUID())).rejects.toMatchObject({ status: 404 });
      await expect(service.listMembers(moderatorId, randomUUID(), {})).rejects.toMatchObject({ status: 404 });
    });
  });
});
