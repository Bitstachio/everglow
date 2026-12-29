/**
 * A member who reports the same thing again for a graver reason, against a
 * real Postgres (docs/moderation.md §2). Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db replaced-reports
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards. S3, push
 * notifications and the logger are stubs.
 */
import { AccessLevel, Report, ReportReason, ReportTargetType } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { SafetyMetricsService } from "src/metrics/safety-metrics.service";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { findOwnEventIds } from "src/moderation/own-case";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { AccountLookupService } from "src/moderation/platform/account-lookup.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { lockEventReports } from "src/moderation/report-closure";
import { ReportsService } from "src/moderation/reports.service";
import {
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  outcomeOf,
  quietLogger,
  untilOneWaits,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|replaced|";
const HOUR_MS = 60 * 60 * 1000;

const { SPAM, HARASSMENT, OTHER, NUDITY_OR_SEXUAL, CHILD_SAFETY, NON_CONSENSUAL_INTIMATE_IMAGE } = ReportReason;
const { PHOTO, MEMBER, EVENT } = ReportTargetType;

describeDbSuite("replaced reports")("a second report for a graver reason", () => {
  const a = newClient();
  const b = newClient();
  const eventIds: string[] = [];
  let eventId: string;
  let organizerId: string;
  let memberId: string;
  let reporterId: string;
  let photoId: string;

  const s3 = {
    copyObject: jest.fn().mockResolvedValue({ sha256: null }),
    deleteObject: jest.fn().mockResolvedValue(undefined),
    headObject: jest.fn().mockResolvedValue({ exists: true }),
  };
  const notifications = {
    notify: jest.fn().mockResolvedValue(0),
    notifyReportToCheck: jest.fn().mockResolvedValue(0),
    kick: jest.fn(),
  };
  const logger = quietLogger();
  const DAILY_LIMIT = 3;
  const config = {
    getOrThrow: (key: string) => (key === "moderation.reportDailyLimit" ? DAILY_LIMIT : 365),
  };
  const reportsOn = (prisma: unknown) =>
    new ReportsService(
      prisma as never,
      new AbilityFactory(prisma as never),
      new PhotoVisibilityService(prisma as never),
      s3 as never,
      { purgeObjects: jest.fn() } as never,
      new EvidenceService(prisma as never, s3 as never, config as never, quietLogger() as never, {} as never),
      notifications as never,
      config as never,
      logger as never,
    );

  const newMember = async (accessLevel: AccessLevel = AccessLevel.PARTICIPANT) => {
    const id = await createUser(a, SUB_PREFIX);
    await addMember(a, eventId, id, accessLevel);
    return id;
  };

  const file = (target: ReportTargetType, reason: ReportReason, prisma: unknown = a, callerId = reporterId) => {
    const dto = { reason, note: `As ${reason}` };
    if (target === PHOTO) return reportsOn(prisma).reportPhoto(photoId, callerId, dto);
    if (target === MEMBER) return reportsOn(prisma).reportMember(eventId, memberId, callerId, dto);
    return reportsOn(prisma).reportEvent(eventId, callerId, dto);
  };
  const saved = (id: string) => a.report.findUniqueOrThrow({ where: { id }, include: { evidence: true } });
  const filed = (callerId = reporterId) =>
    a.report.findMany({ where: { eventId, reporterId: callerId }, orderBy: { createdAt: "asc" } });
  const openReasons = async () => (await filed()).filter(({ status }) => status === "OPEN").map(({ reason }) => reason);
  /** A minute passes, so that times can be told apart. */
  const age = (report: Report, ms = 60_000) =>
    a.report.update({
      where: { id: report.id },
      data: {
        createdAt: new Date(report.createdAt.getTime() - ms),
        removalDueAt: report.removalDueAt && new Date(report.removalDueAt.getTime() - ms),
      },
    });

  beforeEach(async () => {
    jest.clearAllMocks();
    eventId = await createEvent(a, { coverS3Key: `event-covers/${Math.random()}` });
    eventIds.push(eventId);
    organizerId = await newMember(AccessLevel.ORGANIZER);
    memberId = await newMember();
    reporterId = await newMember();
    photoId = await createPhoto(a, eventId, memberId);
  });

  afterEach(async () => {
    await a.report.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanUp(a, eventIds.splice(0), SUB_PREFIX);
  });

  afterAll(() => Promise.all([a.$disconnect(), b.$disconnect()]));

  it.each([
    [PHOTO, SPAM, CHILD_SAFETY],
    [PHOTO, NUDITY_OR_SEXUAL, NON_CONSENSUAL_INTIMATE_IMAGE],
    [PHOTO, NON_CONSENSUAL_INTIMATE_IMAGE, CHILD_SAFETY],
    [MEMBER, HARASSMENT, CHILD_SAFETY],
    [EVENT, SPAM, CHILD_SAFETY],
    [EVENT, OTHER, NON_CONSENSUAL_INTIMATE_IMAGE],
    [EVENT, NON_CONSENSUAL_INTIMATE_IMAGE, CHILD_SAFETY],
  ])(
    "on a %s, %s then %s, is saved in full and closes the first one without a verdict",
    async (target, first, then) => {
      const { id: firstId } = await age(await file(target, first));
      const before = await saved(firstId);
      logger.warn.mockClear();

      const { id } = await file(target, then);

      expect(id).not.toBe(firstId);
      const report = await saved(id);
      expect(report).toMatchObject({ status: "OPEN", reason: then, note: `As ${then}`, queue: "PLATFORM" });
      expect(report.escalatedAt).not.toBeNull();
      expect(report.escalationReasons).toContain(then === CHILD_SAFETY ? "CHILD_SAFETY" : "INTIMATE_IMAGE");
      expect(report.holdReason).toBe(then === CHILD_SAFETY ? "CHILD_SAFETY" : null);
      expect(report.evidence).toMatchObject({ objectS3Key: before.evidence!.objectS3Key });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.escalated", reportId: id, reason: then }),
        expect.anything(),
      );

      const replaced = await saved(firstId);
      expect(replaced).toEqual({
        ...before,
        status: "TARGET_GONE",
        closedReason: "REPLACED",
        closedByRole: "SYSTEM",
        resolvedAt: report.createdAt,
        updatedAt: replaced.updatedAt,
      });
    },
  );

  it("starts the 48 hours of an intimate image, and keeps them running for a child-safety report after it", async () => {
    await file(PHOTO, SPAM);
    const image = await file(PHOTO, NON_CONSENSUAL_INTIMATE_IMAGE);
    expect(image.removalDueAt!.getTime() - image.createdAt.getTime()).toBeCloseTo(48 * HOUR_MS, -3);
    const { removalDueAt } = await age(image, 10 * HOUR_MS);

    expect((await file(PHOTO, CHILD_SAFETY)).removalDueAt).toEqual(removalDueAt);
  });

  it("keeps the cover each report was about", async () => {
    const { coverS3Key: firstCover } = await a.event.findUniqueOrThrow({ where: { id: eventId } });
    const first = await file(EVENT, SPAM);
    const secondCover = `${firstCover}-2`;
    await a.event.update({ where: { id: eventId }, data: { coverS3Key: secondCover } });

    const second = await file(EVENT, NON_CONSENSUAL_INTIMATE_IMAGE);

    expect((await saved(first.id)).evidence?.objectS3Key).toBe(firstCover);
    expect((await saved(second.id)).evidence?.objectS3Key).toBe(secondCover);
  });

  it.each([
    [PHOTO, CHILD_SAFETY, SPAM],
    [PHOTO, CHILD_SAFETY, NON_CONSENSUAL_INTIMATE_IMAGE],
    [PHOTO, NON_CONSENSUAL_INTIMATE_IMAGE, NUDITY_OR_SEXUAL],
    [PHOTO, SPAM, NUDITY_OR_SEXUAL],
    [PHOTO, CHILD_SAFETY, CHILD_SAFETY],
    [MEMBER, CHILD_SAFETY, HARASSMENT],
    [EVENT, NON_CONSENSUAL_INTIMATE_IMAGE, OTHER],
  ])("on a %s, %s then %s, changes nothing", async (target, first, then) => {
    const { id } = await file(target, first);
    const before = await saved(id);

    expect((await file(target, then)).id).toBe(id);

    expect(await saved(id)).toEqual(before);
    expect(await filed()).toHaveLength(1);
  });

  describe("sent at the same moment", () => {
    it.each([PHOTO, MEMBER, EVENT])("twice about a %s, replaces the first one once", async (target) => {
      await age(await file(target, SPAM));

      const answers = await Promise.all([a, b, a, b].map((client) => file(target, CHILD_SAFETY, client)));

      expect(new Set(answers.map(({ id }) => id)).size).toBe(1);
      expect((await filed()).map(({ status, reason }) => [status, reason])).toEqual([
        ["TARGET_GONE", SPAM],
        ["OPEN", CHILD_SAFETY],
      ]);
    });

    it.each([PHOTO, MEMBER, EVENT])("as the first one about a %s, leaves only the graver one open", async (target) => {
      for (const reasons of [
        [SPAM, CHILD_SAFETY],
        [CHILD_SAFETY, SPAM],
      ]) {
        const answers = await Promise.all(reasons.map((reason, i) => outcomeOf(file(target, reason, i ? a : b))));

        expect(answers).toEqual(["succeeded", "succeeded"]);
        expect(await openReasons()).toEqual([CHILD_SAFETY]);
        await a.report.deleteMany({ where: { eventId } });
      }
    });

    it("as an organizer's dismissal, is open whichever came first", async () => {
      for (let round = 0; round < 5; round++) {
        const { id } = await file(PHOTO, SPAM);

        const answers = await Promise.all([
          outcomeOf(reportsOn(b).resolveReport(id, organizerId, "DISMISS")),
          outcomeOf(file(PHOTO, CHILD_SAFETY)),
        ]);

        expect(["succeeded", "REPORT_ALREADY_RESOLVED"]).toContain(answers[0]);
        expect(answers[1]).toBe("succeeded");
        expect(await openReasons()).toEqual([CHILD_SAFETY]);
        await a.report.deleteMany({ where: { eventId } });
      }
    });
  });

  it("waits for a verdict in the event that is being saved", async () => {
    await file(PHOTO, SPAM);
    let second: Promise<unknown> = Promise.resolve();
    await a.$transaction(async (tx) => {
      await lockEventReports(tx, eventId);
      second = outcomeOf(file(PHOTO, CHILD_SAFETY, b));
      await untilOneWaits(a);
      expect(await openReasons()).toEqual([SPAM]);
    });

    expect(await second).toBe("succeeded");
    expect(await openReasons()).toEqual([CHILD_SAFETY]);
  });

  it("leaves no moment without an open report", async () => {
    const first = await file(PHOTO, SPAM);
    let seen: Report[] = [];
    const midway = changedAfter(a, "Report", "createManyAndReturn", async () => {
      seen = await b.report.findMany({ where: { photoId, status: "OPEN" } });
    });

    await file(PHOTO, CHILD_SAFETY, midway);

    expect(seen.map(({ id }) => id)).toEqual([first.id]);
  });

  it("neither ends the event's review nor starts it again", async () => {
    await file(EVENT, NON_CONSENSUAL_INTIMATE_IMAGE);
    const underReviewAt = new Date(Date.now() - HOUR_MS);
    await a.event.update({ where: { id: eventId }, data: { underReviewAt } });

    await file(EVENT, CHILD_SAFETY);

    expect(await a.event.findUnique({ where: { id: eventId }, select: { underReviewAt: true } })).toEqual({
      underReviewAt,
    });
  });

  it("counts the person once, towards the daily limit and among the open reports on the photo", async () => {
    await file(PHOTO, SPAM);
    await file(PHOTO, CHILD_SAFETY);
    expect(await a.report.count({ where: { photoId, status: "OPEN" } })).toBe(1);

    const others = await Promise.all(Array.from({ length: DAILY_LIMIT }, () => createPhoto(a, eventId, memberId)));
    const outcomes: unknown[] = [];
    for (const other of others) {
      outcomes.push(await outcomeOf(reportsOn(a).reportPhoto(other, reporterId, { reason: SPAM })));
    }
    expect(outcomes).toEqual(["succeeded", "succeeded", "REPORT_DAILY_LIMIT_REACHED"]);
  });

  it("starts no waiting time", async () => {
    await file(MEMBER, SPAM);
    const { id } = await file(MEMBER, CHILD_SAFETY);
    await a.report.update({
      where: { id },
      data: { status: "ACTIONED", closedReason: "ACCOUNT_SUSPENDED", closedByRole: "PLATFORM", resolvedAt: new Date() },
    });

    expect(await outcomeOf(file(MEMBER, SPAM))).toBe("succeeded");
  });

  it("takes the first one off the organizers' list, tells them nothing, and answers an old page as usual", async () => {
    const first = await file(MEMBER, SPAM);
    const other = await file(PHOTO, SPAM);
    const listed = async () =>
      (await reportsOn(a).listReports(eventId, organizerId, {})).items.map(({ id }) => id).sort();
    expect(await listed()).toEqual([first.id, other.id].sort());
    jest.clearAllMocks();

    await file(MEMBER, CHILD_SAFETY);

    expect(await listed()).toEqual([other.id]);
    expect(notifications.notifyReportToCheck).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(await outcomeOf(reportsOn(a).resolveReport(first.id, organizerId, "DISMISS"))).toBe(
      "REPORT_ALREADY_RESOLVED",
    );
  });

  describe("about a moderator", () => {
    const platform = new PlatformModerationService(a as never, s3 as never, {} as never, quietLogger() as never);
    const accounts = new AccountLookupService(a as never, quietLogger() as never);
    const aboutThem = async (status?: ("OPEN" | "ACTIONED" | "DISMISSED" | "TARGET_GONE")[]) =>
      (await platform.listReports(memberId, { status })).aboutCaller.map((report) => report.status);

    beforeEach(() => a.user.update({ where: { id: memberId }, data: { platformRole: "MODERATOR" } }));

    it("shows them a replaced report with the status of the one that replaced it", async () => {
      await file(PHOTO, SPAM);
      await file(PHOTO, NON_CONSENSUAL_INTIMATE_IMAGE);
      const { id } = await file(PHOTO, CHILD_SAFETY);
      const counts = async () => (await accounts.open(memberId, memberId)).reportsReceived;

      expect(await aboutThem()).toEqual(["OPEN", "OPEN", "OPEN"]);
      expect(await aboutThem(["TARGET_GONE"])).toEqual([]);
      expect(await counts()).toEqual({ total: 3, open: 3, upheld: 0, dismissed: 0 });

      await a.report.update({
        where: { id },
        data: { status: "DISMISSED", closedReason: "DISMISSED", closedByRole: "PLATFORM", resolvedAt: new Date() },
      });

      expect(await aboutThem()).toEqual([]);
      expect(await aboutThem(["DISMISSED"])).toEqual(["DISMISSED", "DISMISSED", "DISMISSED"]);
      expect(await counts()).toEqual({ total: 3, open: 0, upheld: 0, dismissed: 3 });
    });

    it("leaves the event to them again once the one that replaced it is dismissed", async () => {
      await file(PHOTO, SPAM);
      const { id } = await file(PHOTO, CHILD_SAFETY);
      expect(await findOwnEventIds(a, memberId)).toEqual([eventId]);

      await a.report.update({
        where: { id },
        data: { status: "DISMISSED", closedReason: "DISMISSED", closedByRole: "PLATFORM", resolvedAt: new Date() },
      });

      expect(await findOwnEventIds(a, memberId)).toEqual([]);
    });

    it("stays about whoever organized the event when the first one was filed", async () => {
      await a.eventAccess.updateMany({ where: { userId: memberId }, data: { accessLevel: "ORGANIZER" } });
      await file(EVENT, SPAM);
      await a.eventAccess.deleteMany({ where: { userId: memberId } });

      const { id } = await file(EVENT, CHILD_SAFETY);

      expect(await a.reportFormerOrganizer.findMany({ where: { reportId: id } })).toEqual([
        { reportId: id, userId: memberId },
      ]);
    });
  });

  it("is no outcome of its own in the numbers", async () => {
    // The numbers end with yesterday, so they are read a day later.
    const tomorrow = new Date(Date.now() + 24 * HOUR_MS);
    const numbers = async () => {
      const safety = await new SafetyMetricsService(a as never, config as never).safety(organizerId, {}, tomorrow);
      return { intimateImages: safety.intimateImages, outcomes: safety.days.at(-1)!.outcomes };
    };
    await file(PHOTO, NON_CONSENSUAL_INTIMATE_IMAGE);
    const before = await numbers();

    await file(PHOTO, CHILD_SAFETY);

    expect(await numbers()).toEqual(before);
  });
});
