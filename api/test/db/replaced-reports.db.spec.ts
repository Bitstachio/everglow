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
import { AccessLevel, Prisma, PrismaClient, Report, ReportReason, ReportTargetType } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { removeMemberInTransaction } from "src/events/event-membership";
import { EventsService } from "src/events/events.service";
import { SafetyMetricsService } from "src/metrics/safety-metrics.service";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { assertNoOwnReportWaits, findOwnEventIds } from "src/moderation/own-case";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { AccountLookupService } from "src/moderation/platform/account-lookup.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { PlatformReportMapper } from "src/moderation/platform/platform-report.mapper";
import { lockEventReports } from "src/moderation/report-closure";
import { ReportsService } from "src/moderation/reports.service";
import { EventPlanService } from "src/plans/event-plan.service";
import {
  accountDeletionOn,
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createModerator,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  outcomeOf,
  quietLogger,
  setRole,
  untilOneWaits,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|replaced|";
const HOUR_MS = 60 * 60 * 1000;

const { SPAM, HARASSMENT, OTHER, NUDITY_OR_SEXUAL, CHILD_SAFETY, NON_CONSENSUAL_INTIMATE_IMAGE } = ReportReason;
const { PHOTO, MEMBER, EVENT } = ReportTargetType;

/** The client with `change` run once, right after its first transaction has ended. */
const afterTransaction = (client: PrismaClient, change: () => Promise<unknown>): PrismaClient => {
  let changed = false;
  const run = async (...args: Parameters<PrismaClient["$transaction"]>) => {
    const result: unknown = await client.$transaction(...args);
    if (!changed) {
      changed = true;
      await change();
    }
    return result;
  };
  return new Proxy(client, {
    get: (target, key) => (key === "$transaction" ? run : (Reflect.get(target, key) as unknown)),
  });
};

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
  const dismiss = (id: string) =>
    a.report.update({
      where: { id },
      data: { status: "DISMISSED", closedReason: "DISMISSED", closedByRole: "PLATFORM", resolvedAt: new Date() },
    });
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
        queue: "PLATFORM",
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

  describe("about a person or an event whose picture can change", () => {
    let pictures = 0;
    /** The person's profile picture, or the event's cover, from now on. */
    const setPicture = async (target: ReportTargetType, key: string | null = `pictures/${eventId}/${pictures++}`) => {
      if (target === MEMBER) await a.userDetails.update({ where: { userId: memberId }, data: { avatarS3Key: key } });
      else await a.event.update({ where: { id: eventId }, data: { coverS3Key: key } });
      return key;
    };
    const stillThere = async () =>
      (await filed()).map(({ status, reason, pictureKey }) => [status, reason, pictureKey || null]);

    it.each([MEMBER, EVENT])("replaces the report on the same picture of the %s", async (target) => {
      const picture = await setPicture(target);
      await age(await file(target, NON_CONSENSUAL_INTIMATE_IMAGE));

      await file(target, CHILD_SAFETY);

      expect(await stillThere()).toEqual([
        ["TARGET_GONE", NON_CONSENSUAL_INTIMATE_IMAGE, picture],
        ["OPEN", CHILD_SAFETY, picture],
      ]);
    });

    it.each([
      [MEMBER, "changed"],
      [MEMBER, "removed"],
      [EVENT, "changed"],
      [EVENT, "removed"],
    ] as const)("leaves the first report on the %s open once its picture was %s", async (target, how) => {
      const first = await setPicture(target);
      const earlier = await age(await file(target, NON_CONSENSUAL_INTIMATE_IMAGE));
      const second = await setPicture(target, how === "removed" ? null : undefined);

      const { id, removalDueAt } = await file(target, CHILD_SAFETY);

      expect(await stillThere()).toEqual([
        ["OPEN", NON_CONSENSUAL_INTIMATE_IMAGE, first],
        ["OPEN", CHILD_SAFETY, second],
      ]);
      // Each keeps its own evidence and its own deadline.
      expect((await saved(earlier.id)).evidence?.objectS3Key).toBe(first);
      expect((await saved(earlier.id)).removalDueAt).toEqual(earlier.removalDueAt);
      expect((await saved(id)).evidence?.objectS3Key).toBe(second);
      expect(removalDueAt).toBeNull();
    });

    it.each([
      [MEMBER, NON_CONSENSUAL_INTIMATE_IMAGE],
      [MEMBER, SPAM],
      [EVENT, NON_CONSENSUAL_INTIMATE_IMAGE],
      [EVENT, SPAM],
    ])(
      "takes the same %s report (%s) again for another picture, and returns it for the same one",
      async (target, reason) => {
        const first = await setPicture(target);
        const { id } = await age(await file(target, reason));
        expect((await file(target, reason)).id).toBe(id);
        const second = await setPicture(target);

        const other = await file(target, reason);

        expect(other.id).not.toBe(id);
        expect((await file(target, reason)).id).toBe(other.id);
        await setPicture(target, first);
        expect((await file(target, reason)).id).toBe(id);
        expect(await stillThere()).toEqual([
          ["OPEN", reason, first],
          ["OPEN", reason, second],
        ]);
      },
    );

    it.each([MEMBER, EVENT])("files one report at the same moment on a %s without a picture", async (target) => {
      await setPicture(target, null);

      const answers = await Promise.all([a, b, a, b].map((client) => file(target, SPAM, client)));

      expect(new Set(answers.map(({ id }) => id)).size).toBe(1);
      expect(await stillThere()).toEqual([["OPEN", SPAM, null]]);
    });

    it.each([MEMBER, EVENT])("lets the database refuse a second one on a %s without a picture", async (targetType) => {
      // Without the service's lock, and as the API from before the column writes it.
      const row = {
        eventId,
        eventTitle: "Db test",
        reporterId,
        targetType,
        reportedUserId: targetType === MEMBER ? memberId : null,
        reason: SPAM,
      };
      const saves = [a, b, a, b].map((client) => client.report.createMany({ data: [row], skipDuplicates: true }));

      expect((await Promise.all(saves)).reduce((sum, { count }) => sum + count, 0)).toBe(1);
    });

    it("counts both towards the daily limit", async () => {
      const outcomes: unknown[] = [];
      for (let i = 0; i <= DAILY_LIMIT; i++) {
        await setPicture(MEMBER);
        outcomes.push(await outcomeOf(file(MEMBER, SPAM)));
      }
      expect(outcomes).toEqual(["succeeded", "succeeded", "succeeded", "REPORT_DAILY_LIMIT_REACHED"]);
    });

    it("counts one person once towards the review of the event", async () => {
      const isUnderReview = async () =>
        (await a.event.findUniqueOrThrow({ where: { id: eventId } })).underReviewAt !== null;
      await file(EVENT, SPAM);
      await setPicture(EVENT);
      await file(EVENT, SPAM);
      expect(await openReasons()).toHaveLength(2);
      expect(await isUnderReview()).toBe(false);

      await file(EVENT, SPAM, a, memberId);
      expect(await isUnderReview()).toBe(true);
    });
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

  it.each([
    [CHILD_SAFETY, "succeeded"],
    [NON_CONSENSUAL_INTIMATE_IMAGE, "succeeded"],
    [SPAM, "REPORT_RECENTLY_DISMISSED"],
  ])("for %s, finds the photo when the first one is dismissed while it is being looked up", async (reason, answer) => {
    const { id } = await file(PHOTO, SPAM);
    // The first one hid the photo from the reporter in the read before this.
    const midway = changedAfter(a, "Photo", "count", () => reportsOn(b).resolveReport(id, organizerId, "DISMISS"));

    expect(await outcomeOf(file(PHOTO, reason, midway))).toBe(answer);

    expect((await saved(id)).status).toBe("DISMISSED");
    expect(await openReasons()).toEqual(answer === "succeeded" ? [reason] : []);
  });

  it.each([
    [MEMBER, CHILD_SAFETY],
    [MEMBER, NON_CONSENSUAL_INTIMATE_IMAGE],
    [EVENT, CHILD_SAFETY],
    [EVENT, NON_CONSENSUAL_INTIMATE_IMAGE],
  ])("about a %s, is filed again when the same one (%s) is decided before it is returned", async (target, reason) => {
    await a.userDetails.update({ where: { userId: memberId }, data: { avatarS3Key: `avatars/${memberId}` } });
    const { id: firstId } = await file(target, reason);
    const midway = changedAfter(a, "Report", "createManyAndReturn", () => dismiss(firstId));

    const { id } = await file(target, reason, midway);

    expect(id).not.toBe(firstId);
    expect((await saved(id)).evidence).not.toBeNull();
    expect((await filed()).map(({ status }) => status)).toEqual(["DISMISSED", "OPEN"]);
  });

  describe("about a member who is removed at the same moment", () => {
    const remove = (prisma: unknown = b) =>
      (prisma as typeof b).$transaction(async (tx) => {
        await lockEventReports(tx, eventId);
        await removeMemberInTransaction(tx, {
          eventId,
          userId: memberId,
          removedBy: { id: organizerId, role: "ORGANIZER" },
          photos: "KEEP",
        });
      });

    beforeEach(() => notifications.notifyReportToCheck.mockClear());

    const expectNothingFiled = async (reports: number) => {
      expect(await openReasons()).toEqual([]);
      expect(await filed()).toHaveLength(reports);
      expect(notifications.notifyReportToCheck).not.toHaveBeenCalled();
    };

    it("answers TARGET_NOT_A_MEMBER when the earlier report is decided by it before it is returned", async () => {
      const { id } = await file(MEMBER, SPAM);
      notifications.notifyReportToCheck.mockClear();
      const midway = afterTransaction(a, () => reportsOn(b).resolveReport(id, organizerId, "REMOVE_MEMBER"));

      expect(await outcomeOf(file(MEMBER, SPAM, midway))).toBe("TARGET_NOT_A_MEMBER");
      await expectNothingFiled(1);
    });

    it.each([SPAM, CHILD_SAFETY])("answers TARGET_NOT_A_MEMBER to %s when they were just looked up", async (reason) => {
      const midway = changedAfter(a, "EventAccess", "findUnique", () => remove());

      expect(await outcomeOf(file(MEMBER, reason, midway))).toBe("TARGET_NOT_A_MEMBER");
      await expectNothingFiled(0);
    });

    it("waits for a removal that is being saved", async () => {
      let second: Promise<unknown> = Promise.resolve();
      const removing = changedAfter(b, "EventAccess", "deleteMany", async () => {
        second = outcomeOf(file(MEMBER, SPAM));
        await untilOneWaits(b);
      });

      await remove(removing);

      expect(await second).toBe("TARGET_NOT_A_MEMBER");
      await expectNothingFiled(0);
    });

    it.each<[string, (client: unknown, id: string) => Promise<unknown>]>([
      ["an organizer's", (client, id) => reportsOn(client).resolveReport(id, organizerId, "REMOVE_MEMBER")],
      [
        "Everglow's",
        async (client, id) =>
          reportsOn(client).resolveAsPlatform(id, (await createModerator(a, SUB_PREFIX)).id, "REMOVE_MEMBER"),
      ],
    ])("waits for %s decision to remove them, which closes the earlier report", async (_whose, decide) => {
      const { id } = await file(MEMBER, SPAM);
      notifications.notifyReportToCheck.mockClear();
      let second: Promise<unknown> = Promise.resolve();
      const deciding = changedAfter(b, "Report", "updateManyAndReturn", async () => {
        second = outcomeOf(file(MEMBER, SPAM));
        await untilOneWaits(b);
      });

      expect(await outcomeOf(decide(deciding, id))).toBe("succeeded");

      expect(await second).toBe("TARGET_NOT_A_MEMBER");
      await expectNothingFiled(1);
    });

    it("is saved first when the removal comes while it is", async () => {
      let removed: Promise<unknown> = Promise.resolve();
      const midway = changedAfter(a, "Report", "createManyAndReturn", async () => {
        removed = outcomeOf(remove());
        await untilOneWaits(a);
      });

      expect(await outcomeOf(file(MEMBER, SPAM, midway))).toBe("succeeded");
      expect(await removed).toBe("succeeded");
      expect(await openReasons()).toEqual([SPAM]);
    });
  });

  describe("sent again while the event's members change", () => {
    const eventsOn = (client: unknown) =>
      new EventsService(
        client as never,
        new AbilityFactory(client as never),
        { purgeObjects: jest.fn().mockResolvedValue(undefined) } as never,
        {} as never,
        new EventPlanService(client as never),
        {} as never,
        { kick: jest.fn() } as never,
        { kick: jest.fn() } as never,
        quietLogger() as never,
      );
    const join = async (client: unknown) => {
      const id = await createUser(a, SUB_PREFIX);
      await a.user.update({ where: { id }, data: { termsAcceptedAt: new Date() } });
      return eventsOn(client).joinByInvitationUrl(id, `dbtest-${eventId}`);
    };
    const leave = (client: unknown) => eventsOn(client).leaveEvent(eventId, memberId, "DELETE");
    const deleteAccount = (client: unknown) => accountDeletionOn(client).users.remove(memberId, "DELETE");
    /** Right after the repeat has read the member: from then on it is not turned away early. */
    const onceRead = (change: () => Promise<unknown>) => changedAfter(a, "EventAccess", "findUnique", change);

    beforeEach(async () => {
      await a.eventInvite.create({ data: { eventId, token: `dbtest-${eventId}`, accessLevel: "PARTICIPANT" } });
      await file(MEMBER, SPAM);
    });

    // Both end without an error; which answer the repeat gets depends on what it finds afterwards.
    const ANSWERS = ["succeeded", "TARGET_NOT_A_MEMBER"];

    it.each<[string, Prisma.ModelName, string, (client: unknown) => Promise<unknown>]>([
      ["the member leaving with their photos", "Photo", "deleteMany", leave],
      ["the deletion of their account", "UserDetails", "findUnique", deleteAccount],
    ])("waits for %s", async (_what, model, operation, change) => {
      let changed: Promise<unknown> = Promise.resolve();
      const late = onceRead(
        () =>
          new Promise<void>((resolve) => {
            const changing = changedAfter(b, model, operation, () => {
              resolve();
              return untilOneWaits(b);
            });
            changed = outcomeOf(change(changing)).finally(resolve);
          }),
      );

      expect(ANSWERS).toContain(await outcomeOf(file(MEMBER, SPAM, late)));
      expect(await changed).toBe("succeeded");
    });

    it.each<[string, (client: unknown) => Promise<unknown>]>([
      ["the member leaving with their photos", leave],
      ["the deletion of their account", deleteAccount],
    ])("makes %s wait until it is answered", async (_what, change) => {
      let changed: Promise<unknown> = Promise.resolve();
      const midway = changedAfter(a, "Report", "createManyAndReturn", async () => {
        changed = outcomeOf(change(b));
        await untilOneWaits(a);
      });

      expect(ANSWERS).toContain(await outcomeOf(file(MEMBER, SPAM, midway)));
      expect(await changed).toBe("succeeded");
    });

    it("lets someone join without waiting for it", async () => {
      let joined: unknown;
      const midway = changedAfter(a, "Report", "createManyAndReturn", async () => {
        joined = await outcomeOf(join(b));
      });

      expect(await outcomeOf(file(MEMBER, SPAM, midway))).toBe("succeeded");
      expect(joined).toBe("succeeded");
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

  describe("in the organizers' list", () => {
    const listed = async (status?: "OPEN" | "DISMISSED" | "TARGET_GONE") =>
      (await reportsOn(a).listReports(eventId, organizerId, { status })).items.map((report) => [
        report.id,
        report.reason,
        report.queue,
        report.status,
        report.resolvedAt,
      ]);

    it.each([PHOTO, MEMBER])(
      "shows the first one about a %s as with the platform until the other is decided",
      async (target) => {
        const { id: firstId } = await file(target, SPAM);
        // A photo's is replaced twice; a member can't be reported for an intimate image.
        if (target === PHOTO) await file(target, NON_CONSENSUAL_INTIMATE_IMAGE);
        const { id } = await file(target, CHILD_SAFETY);

        const waiting = [[firstId, SPAM, "PLATFORM", "OPEN", null]];
        expect(await listed()).toEqual(waiting);
        expect(await listed("OPEN")).toEqual(waiting);
        expect(await listed("TARGET_GONE")).toEqual([]);

        const { resolvedAt } = await dismiss(id);

        const decided = [[firstId, SPAM, "PLATFORM", "DISMISSED", resolvedAt]];
        expect(await listed()).toEqual(decided);
        expect(await listed("DISMISSED")).toEqual(decided);
        expect(await listed("OPEN")).toEqual([]);
      },
    );

    it("pages through them like any other", async () => {
      const first = await age(await file(MEMBER, SPAM));
      await file(MEMBER, CHILD_SAFETY);
      const other = await file(PHOTO, SPAM);
      const page = (cursor?: string) =>
        reportsOn(a).listReports(eventId, organizerId, { status: "OPEN", limit: 1, cursor });

      const { items, nextCursor } = await page();
      const next = await page(nextCursor!);

      expect([...items, ...next.items].map(({ id }) => id)).toEqual([other.id, first.id]);
      expect(next.nextCursor).toBeNull();
    });

    it("tells them nothing, and answers a verdict from an old page as for any report with the platform", async () => {
      const { id } = await file(MEMBER, SPAM);
      jest.clearAllMocks();

      const other = await file(MEMBER, CHILD_SAFETY);

      expect(notifications.notifyReportToCheck).not.toHaveBeenCalled();
      expect(notifications.notify).not.toHaveBeenCalled();
      const verdict = () => outcomeOf(reportsOn(a).resolveReport(id, organizerId, "DISMISS"));
      expect(await verdict()).toBe("REPORT_ESCALATED");
      await dismiss(other.id);
      expect(await verdict()).toBe("REPORT_ESCALATED");
    });
  });

  describe("about a moderator", () => {
    const platform = new PlatformModerationService(a as never, s3 as never, {} as never, quietLogger() as never);
    const accounts = new AccountLookupService(a as never, quietLogger() as never);
    const aboutThem = async (status?: ("OPEN" | "ACTIONED" | "DISMISSED" | "TARGET_GONE")[]) =>
      (await platform.listReports(memberId, { status })).aboutCaller.map((report) => report.status);

    beforeEach(() => setRole(a, memberId, "MODERATOR"));

    it("shows them a replaced report with the status of the one that replaced it", async () => {
      await file(PHOTO, SPAM);
      await file(PHOTO, NON_CONSENSUAL_INTIMATE_IMAGE);
      const { id } = await file(PHOTO, CHILD_SAFETY);
      const counts = async () => (await accounts.open(memberId, memberId)).reportsReceived;

      expect(await aboutThem()).toEqual(["OPEN", "OPEN", "OPEN"]);
      expect(await aboutThem(["TARGET_GONE"])).toEqual([]);
      expect(await counts()).toEqual({ total: 3, open: 3, upheld: 0, dismissed: 0 });

      await dismiss(id);

      expect(await aboutThem()).toEqual([]);
      expect(await aboutThem(["DISMISSED"])).toEqual(["DISMISSED", "DISMISSED", "DISMISSED"]);
      expect(await counts()).toEqual({ total: 3, open: 0, upheld: 0, dismissed: 3 });
    });

    it("leaves the event to them again once the one that replaced it is dismissed", async () => {
      await file(PHOTO, SPAM);
      const { id } = await file(PHOTO, CHILD_SAFETY);
      expect(await findOwnEventIds(a, memberId)).toEqual([eventId]);

      await dismiss(id);

      expect(await findOwnEventIds(a, memberId)).toEqual([]);
    });

    it("keeps the first one waiting for them when the other is about someone else", async () => {
      await a.event.update({ where: { id: eventId }, data: { coverUpdatedById: memberId } });
      await file(EVENT, SPAM);
      await a.event.update({ where: { id: eventId }, data: { coverUpdatedById: organizerId } });
      const { id } = await file(EVENT, CHILD_SAFETY);
      const actsElsewhere = () => outcomeOf(assertNoOwnReportWaits(a, memberId));

      expect(await aboutThem()).toEqual(["OPEN"]);
      expect(await findOwnEventIds(a, memberId)).toEqual([eventId]);
      expect(await actsElsewhere()).toBe("OWN_REPORT_WAITS");

      await dismiss(id);

      expect(await aboutThem(["DISMISSED"])).toEqual(["DISMISSED"]);
      expect(await findOwnEventIds(a, memberId)).toEqual([]);
      expect(await actsElsewhere()).toBe("succeeded");
    });

    it("tells them no deadline", async () => {
      await file(PHOTO, NON_CONSENSUAL_INTIMATE_IMAGE);

      const { aboutCaller } = PlatformReportMapper.toListResponseDto(await platform.listReports(memberId, {}));

      expect(aboutCaller).toEqual([expect.objectContaining({ status: "OPEN", removalDueAt: null })]);
    });

    it("counts in the numbers what the list shows them", async () => {
      await file(PHOTO, SPAM);
      const { id } = await file(PHOTO, CHILD_SAFETY);
      const numbers = async (moderatorId: string) => {
        const tomorrow = new Date(Date.now() + 24 * HOUR_MS);
        const { aboutCaller, days } = await new SafetyMetricsService(a as never, config as never).safety(
          moderatorId,
          {},
          tomorrow,
        );
        return { aboutCaller, ...days.at(-1)!.outcomes };
      };
      const others = await numbers((await createModerator(a, SUB_PREFIX)).id);
      const theirs = await numbers(memberId);

      expect(theirs).toEqual({ ...others, aboutCaller: 2, open: others.open + 1 });

      await dismiss(id);

      expect(await numbers(memberId)).toEqual({ ...theirs, open: theirs.open - 2, dismissed: theirs.dismissed + 2 });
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
    const { id: moderatorId } = await createModerator(a, SUB_PREFIX);
    const numbers = async () => {
      const safety = await new SafetyMetricsService(a as never, config as never).safety(moderatorId, {}, tomorrow);
      return { intimateImages: safety.intimateImages, outcomes: safety.days.at(-1)!.outcomes };
    };
    await file(PHOTO, NON_CONSENSUAL_INTIMATE_IMAGE);
    const before = await numbers();

    await file(PHOTO, CHILD_SAFETY);

    expect(await numbers()).toEqual(before);
  });
});
