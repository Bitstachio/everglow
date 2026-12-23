/**
 * The dashboard's report list against a real Postgres: what each filter finds,
 * in which order they come, and that no filter tells a moderator anything about
 * a report on themselves (docs/moderation.md §8). Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards. The logger
 * is a stub.
 */
import {
  PlatformRole,
  Prisma,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { PlatformReportSort } from "src/moderation/platform/platform-report-order";
import { removalDueAtFor } from "src/moderation/report-deadlines";
import { ListPlatformReportsQueryDto } from "src/moderation/platform/dto/list-platform-reports-query.dto";
import { cleanUp, createEvent, createUser, describeDbSuite, newClient, quietLogger } from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|reportlist|";

describeDbSuite("platform report list")("the dashboard's report list on Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const service = new PlatformModerationService(prisma as never, {} as never, {} as never, logger as never);
  const eventIds: string[] = [];
  const reportIds: string[] = [];
  let eventId: string;
  let moderatorId: string;

  /** Filed a minute after the one before it, unless the test says when. */
  const newReport = async (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "Lake weekend",
        targetType: ReportTargetType.MEMBER,
        reason: ReportReason.SPAM,
        queue: ReportQueue.PLATFORM,
        createdAt: new Date(Date.UTC(2026, 11, 1, 0, reportIds.length)),
        ...data,
      },
    });
    reportIds.push(id);
    return id;
  };
  /** Always within the test's own event, whatever else the database holds. */
  const list = (query: ListPlatformReportsQueryDto = {}) => service.listReports(moderatorId, { eventId, ...query });
  const idsOf = async (query?: ListPlatformReportsQueryDto) => (await list(query)).items.map(({ id }) => id);
  const newUser = () => createUser(prisma, SUB_PREFIX);

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
  });

  beforeEach(async () => {
    eventId = await createEvent(prisma);
    eventIds.push(eventId);
    moderatorId = await newUser();
    await prisma.user.update({ where: { id: moderatorId }, data: { platformRole: PlatformRole.MODERATOR } });
  });

  afterEach(async () => {
    await prisma.report.deleteMany({ where: { id: { in: reportIds.splice(0) } } });
    await cleanUp(prisma, eventIds.splice(0), SUB_PREFIX);
  });
  afterAll(() => prisma.$disconnect());

  describe("filters", () => {
    it("shows the platform's OPEN reports, or the queues and states asked for", async () => {
      const platform = await newReport();
      const organizers = await newReport({ queue: ReportQueue.ORGANIZERS });
      const dismissed = await newReport({ status: ReportStatus.DISMISSED, resolvedAt: new Date() });
      const gone = await newReport({
        queue: ReportQueue.ORGANIZERS,
        status: ReportStatus.TARGET_GONE,
        resolvedAt: new Date(),
      });

      expect(await idsOf()).toEqual([platform]);
      expect(await idsOf({ queue: ["ORGANIZERS"] })).toEqual([organizers]);
      expect(
        await idsOf({ queue: ["PLATFORM", "ORGANIZERS"], status: ["ACTIONED", "DISMISSED", "TARGET_GONE"] }),
      ).toEqual([dismissed, gone]);
    });

    it("finds reports by reason, by who filed them and by whom they are about", async () => {
      const [reporterId, subjectId] = [await newUser(), await newUser()];
      const filed = await newReport({ reporterId, reason: ReportReason.HARASSMENT });
      const named = await newReport({ reportedUserId: subjectId, reason: ReportReason.VIOLENCE });
      const theirCover = await newReport({ evidence: { create: { subjectUserId: subjectId } } });

      expect(await idsOf({ reason: ["HARASSMENT", "VIOLENCE"] })).toEqual([filed, named]);
      expect(await idsOf({ reporterId })).toEqual([filed]);
      expect(await idsOf({ subjectUserId: subjectId })).toEqual([named, theirCover]);
      expect(await idsOf({ subjectUserId: subjectId, reason: ["SPAM"] })).toEqual([theirCover]);
    });

    it("searches the event's title as reported, whatever the case, and takes a whole report id", async () => {
      const lake = await newReport();
      const sale = await newReport({ eventTitle: "50% off_now" });

      expect(await idsOf({ search: "LAKE" })).toEqual([lake]);
      expect(await idsOf({ search: sale })).toEqual([sale]);
      expect(await idsOf({ search: sale.slice(0, 8) })).toEqual([]);
    });

    it.each([
      ["%", 1],
      ["f_n", 1],
      ["k_w", 0],
      ["\\", 0],
    ])("takes %s in a search as that text, not as a wildcard", async (search, found) => {
      await newReport();
      await newReport({ eventTitle: "50% off_now" });

      expect(await idsOf({ search })).toHaveLength(found);
    });
  });

  describe("orders", () => {
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);

    it("puts the most urgent first, page by page, with when each is due", async () => {
      const later = await newReport({ escalatedAt: hoursAgo(1) });
      const soon = await newReport({ escalatedAt: hoursAgo(20) });
      const filedAt = hoursAgo(2);
      const intimate = await newReport({
        reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
        createdAt: filedAt,
        escalatedAt: filedAt,
        removalDueAt: removalDueAtFor(ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE, filedAt),
      });
      const own = await newReport({ escalatedAt: hoursAgo(23), reportedUserId: moderatorId });

      const first = await list({ sort: PlatformReportSort.TIME_LEFT, limit: 2 });
      const second = await list({ sort: PlatformReportSort.TIME_LEFT, limit: 2, cursor: first.nextCursor! });

      expect(first.items.map(({ id }) => id)).toEqual([intimate, soon]);
      expect(first.items[0].evidence).toBeNull();
      expect(second.items.map(({ id }) => id)).toEqual([later]);
      expect(second.nextCursor).toBeNull();
      expect(first.aboutCaller.map(({ report }) => report.id)).toEqual([own]);
    });

    it("lists closed reports from the last one closed, each once", async () => {
      const closed = (resolvedAt: Date) => newReport({ status: ReportStatus.DISMISSED, resolvedAt });
      const [sameMoment, before] = [hoursAgo(5), hoursAgo(9)];
      const oldest = await closed(before);
      const pair = [await closed(sameMoment), await closed(sameMoment)].sort().reverse();
      const newest = await closed(hoursAgo(1));
      const query = { sort: PlatformReportSort.RECENTLY_CLOSED, status: [ReportStatus.DISMISSED], limit: 1 };

      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({ ...query, cursor });
        seen.push(...page.items.map(({ id }) => id));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);

      expect(seen).toEqual([newest, ...pair, oldest]);
    });
  });

  describe("a report about the moderator", () => {
    it("comes with the first page only, takes no place in any, and doesn't end the list early", async () => {
      const own = await newReport({ reportedUserId: moderatorId });
      const others = [await newReport(), await newReport(), await newReport()];

      const first = await list({ limit: 2 });
      const second = await list({ limit: 2, cursor: first.nextCursor! });

      expect(first.items.map(({ id }) => id)).toEqual(others.slice(0, 2));
      expect(first.aboutCaller.map(({ report }) => report.id)).toEqual([own]);
      expect(second.items.map(({ id }) => id)).toEqual(others.slice(2));
      expect(second).toMatchObject({ aboutCaller: [], nextCursor: null });
    });

    it("is found by no filter that asks what it says", async () => {
      const reporterId = await newUser();
      const own = await newReport({ reportedUserId: moderatorId, reporterId, reason: ReportReason.VIOLENCE });
      const nothing = { items: [], aboutCaller: [], nextCursor: null };

      for (const query of [
        { reason: [ReportReason.VIOLENCE] },
        { reporterId },
        { subjectUserId: moderatorId },
        { search: "lake" },
        { search: own },
      ]) {
        expect(await list({ ...query, limit: 1 })).toEqual(nothing);
      }
      expect((await list()).aboutCaller.map(({ report }) => report.id)).toEqual([own]);
    });

    // Child safety goes straight to the platform, so the queue would say what it is about.
    it("is listed whatever queue was asked for, and still by its state", async () => {
      const waiting = await newReport({ reportedUserId: moderatorId, queue: ReportQueue.ORGANIZERS });
      const escalated = await newReport({ reportedUserId: moderatorId, reason: ReportReason.CHILD_SAFETY });

      for (const queue of [undefined, ["PLATFORM"], ["ORGANIZERS"]] as (ReportQueue[] | undefined)[]) {
        const { items, aboutCaller } = await list({ queue });
        expect(items).toEqual([]);
        expect(aboutCaller.map(({ report }) => report.id).sort()).toEqual([waiting, escalated].sort());
      }
      expect((await list({ status: ["ACTIONED"] })).aboutCaller).toEqual([]);
    });
  });
});
