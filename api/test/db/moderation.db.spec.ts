/**
 * The moderation SQL that every other suite mocks, against a real Postgres:
 * the escalation `UPDATE`, the partial unique indexes behind "one OPEN report
 * per member and target", the event row lock between a new event report and
 * the review lift, the username scrub, a report saved together with its
 * pushes, two platform removals of the last two
 * organizers, and the stale-report check run by two instances at once. Opt-in, and not in CI:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at an empty database with every migration applied (prisma migrate
 * deploy). It creates its own users and events and deletes them afterwards.
 * S3, push notifications and the logger are stubs.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "crypto";
import {
  AccessLevel,
  PhotoStatus,
  PrismaClient,
  ReportClosedReason,
  ReportActorRole,
  ReportEscalation,
  ReportHoldReason,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { escalateToPlatform } from "src/moderation/report-escalation";
import { ReportsService } from "src/moderation/reports.service";
import { liftReviewWhenEventReportsSettled } from "src/moderation/review-lift";
import { NotificationPreferencesService } from "src/notifications/notification-preferences.service";
import { NotificationsService } from "src/notifications/notifications.service";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { createModerator } from "./helpers";

const url = process.env.DB_TEST_DATABASE_URL;
// Under "dbtest|", so the notifications suite's empty-database guard accepts leftovers of a killed run.
const SUB_PREFIX = "dbtest|moderation|";
const INVITATION_PREFIX = "dbtest-moderation-";

if (!url) {
  console.warn("Skipped the moderation suite: set DB_TEST_DATABASE_URL to a migrated Postgres database to run it.");
}
const describeDb = url ? describe : describe.skip;

const newClient = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: url as string }) });
const quietLogger = () => ({
  setContext: jest.fn(),
  info: jest.fn(),
  warn: jest.fn<void, [{ event?: string }, string]>(),
  error: jest.fn(),
  debug: jest.fn(),
});

/** Resolves once `parties` callers have arrived, or after `fallbackMs` so a missing party cannot hang the suite. */
const meeting = (parties: number, fallbackMs = 1500) => {
  let arrived = 0;
  let release!: () => void;
  const everyone = new Promise<void>((resolve) => {
    release = resolve;
  });
  const timer = setTimeout(release, fallbackMs);
  return () => {
    arrived += 1;
    if (arrived >= parties) {
      clearTimeout(timer);
      release();
    }
    return everyone;
  };
};

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describeDb("moderation against Postgres", () => {
  const a = newClient();
  const b = newClient();
  // Set before anything is created, so a failed setup can never leave the cleanup without a filter.
  const eventId = randomUUID();
  const reviewEventId = randomUUID();
  let reporterId: string;
  let otherReporterId: string;
  let subjectId: string;
  let photoId: string;

  const createMember = async (eventIdForAccess: string, accessLevel: AccessLevel = AccessLevel.PARTICIPANT) => {
    const id = randomUUID();
    await a.user.create({
      data: {
        id,
        providerSub: `${SUB_PREFIX}${id}`,
        details: { create: { username: `mod${id.slice(0, 8)}`, name: "Moderation" } },
      },
    });
    await a.eventAccess.create({ data: { userId: id, eventId: eventIdForAccess, accessLevel } });
    return id;
  };

  const createEvent = async (id: string, planId: string) =>
    a.event.create({
      data: {
        id,
        title: "Moderation",
        date: new Date(),
        invitationUrl: `${INVITATION_PREFIX}${id}`,
        planId,
        timezone: "UTC",
        galleryOpensAt: new Date(),
      },
    });

  /** A report row written directly, for what the tests start from. */
  const insertReport = (
    data: Partial<Parameters<typeof a.report.create>[0]["data"]> & { reporterId: string; eventId: string },
  ) =>
    a.report.create({
      data: {
        targetType: ReportTargetType.MEMBER,
        reason: ReportReason.OTHER,
        eventTitle: "Moderation",
        ...data,
      },
    });

  const cleanUp = async () => {
    const mine = { OR: [{ eventId: { in: [eventId, reviewEventId] } }, { reporterId: { in: await memberIds() } }] };
    await a.report.deleteMany({ where: mine });
  };
  const memberIds = async () =>
    (await a.user.findMany({ where: { providerSub: { startsWith: SUB_PREFIX } }, select: { id: true } })).map(
      (user) => user.id,
    );

  /**
   * Everything this suite ever created, also by a killed run. Reports are found
   * through their event: they outlive it, and their reporter, with no link left.
   */
  const removeAll = async () => {
    const invitationUrl = { startsWith: INVITATION_PREFIX };
    await a.report.deleteMany({ where: { event: { invitationUrl } } });
    await a.event.deleteMany({ where: { invitationUrl } });
    await a.staff.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    await a.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
  };

  beforeAll(async () => {
    await removeAll();
    const plan = await a.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } });
    await createEvent(eventId, plan.id);
    await createEvent(reviewEventId, plan.id);
    reporterId = await createMember(eventId);
    otherReporterId = await createMember(eventId);
    subjectId = await createMember(eventId);
    photoId = randomUUID();
    await a.photo.create({
      data: {
        id: photoId,
        eventId,
        addedById: subjectId,
        s3Key: buildPhotoS3Key(eventId, photoId),
        contentType: "image/jpeg",
        sizeBytes: 1024,
        status: PhotoStatus.READY,
      },
    });
  });

  afterAll(async () => {
    await removeAll();
    await Promise.all([a.$disconnect(), b.$disconnect()]);
  });

  afterEach(async () => {
    await cleanUp();
    await a.event.updateMany({ where: { id: { in: [eventId, reviewEventId] } }, data: { underReviewAt: null } });
    await a.eventAccess.deleteMany({ where: { eventId: reviewEventId } });
  });

  describe("escalateToPlatform", () => {
    it.each(["America/Los_Angeles", "Pacific/Auckland"])(
      "moves only OPEN reports in the organizers' queue, appends the reason, and stores escalatedAt in UTC when the session time zone is %s",
      async (zone) => {
        const earlier = new Date("2026-01-02T03:04:05.000Z");
        const waiting = await insertReport({
          reporterId,
          eventId,
          reportedUserId: subjectId,
          escalationReasons: [ReportEscalation.SEVERE_REASON],
        });
        const alreadyWithPlatform = await insertReport({
          reporterId: otherReporterId,
          eventId,
          reportedUserId: subjectId,
          queue: ReportQueue.PLATFORM,
          escalatedAt: earlier,
          escalationReasons: [ReportEscalation.TARGET_IS_EVENT],
        });
        const settled = await insertReport({
          reporterId,
          eventId,
          targetType: ReportTargetType.PHOTO,
          photoId,
          reportedUserId: subjectId,
          status: ReportStatus.DISMISSED,
          resolvedAt: earlier,
          closedReason: ReportClosedReason.DISMISSED,
          closedByRole: ReportActorRole.ORGANIZER,
        });
        const notAsked = await insertReport({ reporterId: subjectId, eventId, reportedUserId: reporterId });
        const ids = [waiting.id, alreadyWithPlatform.id, settled.id];

        const before = Date.now();
        // One transaction, so the SET LOCAL and the UPDATE share a connection.
        const moved = await a.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL TIME ZONE '${zone}'`);
          return escalateToPlatform(tx, ids, ReportEscalation.ORGANIZER_TIMEOUT);
        });
        const after = Date.now();

        expect(moved).toEqual([
          {
            id: waiting.id,
            eventId,
            targetType: ReportTargetType.MEMBER,
            photoId: null,
            reportedUserId: subjectId,
            reason: ReportReason.OTHER,
          },
        ]);
        const rows = new Map(
          (await a.report.findMany({ where: { id: { in: [...ids, notAsked.id] } } })).map((row) => [row.id, row]),
        );
        const movedRow = rows.get(waiting.id)!;
        expect(movedRow.queue).toBe(ReportQueue.PLATFORM);
        expect(movedRow.status).toBe(ReportStatus.OPEN);
        expect(movedRow.escalationReasons).toEqual([
          ReportEscalation.SEVERE_REASON,
          ReportEscalation.ORGANIZER_TIMEOUT,
        ]);
        // timestamp(3) without a zone: UTC read back by Prisma, so the zone of the session must not show.
        for (const stored of [movedRow.escalatedAt!, movedRow.updatedAt]) {
          expect(stored.getTime()).toBeGreaterThanOrEqual(before - 1000);
          expect(stored.getTime()).toBeLessThanOrEqual(after + 1000);
        }

        const withPlatform = rows.get(alreadyWithPlatform.id)!;
        expect(withPlatform.escalatedAt).toEqual(earlier);
        expect(withPlatform.escalationReasons).toEqual([ReportEscalation.TARGET_IS_EVENT]);
        const closed = rows.get(settled.id)!;
        expect(closed).toMatchObject({
          status: ReportStatus.DISMISSED,
          queue: ReportQueue.ORGANIZERS,
          escalatedAt: null,
        });
        expect(closed.escalationReasons).toEqual([]);
        // Not in the list of ids: left alone however it looks.
        expect(rows.get(notAsked.id)).toMatchObject({ queue: ReportQueue.ORGANIZERS, escalatedAt: null });
      },
    );
  });

  describe("a first report filed twice at once", () => {
    /**
     * The service on its own client, with a meeting point just before the
     * insert: both submissions have passed every check by then. They take
     * turns on the target's lock, so the second one's wait for the first runs
     * out, and it inserts nothing over the partial unique index.
     */
    const reportsOn = (client: PrismaClient, atInsert: () => Promise<void>) => {
      const gated = client.$extends({
        query: {
          report: {
            async createManyAndReturn({ args, query }) {
              await atInsert();
              return query(args);
            },
          },
        },
      });
      const evidence = new EvidenceService(
        gated as never,
        {} as never,
        {} as never,
        quietLogger() as never,
        {} as never,
      );
      return new ReportsService(
        gated as never,
        new AbilityFactory(gated as never),
        new PhotoVisibilityService(gated as never),
        {} as never,
        {} as never,
        evidence,
        { notifyReportToCheck: jest.fn().mockResolvedValue(0), kick: jest.fn() } as never,
        { getOrThrow: () => 20 } as never,
        quietLogger() as never,
      );
    };

    it("gives one row for two concurrent first reports by the same member on the same photo, and the same for a member and an event", async () => {
      const dto = { reason: ReportReason.OTHER };
      const races: Array<{
        name: string;
        file: (service: ReportsService) => Promise<{ id: string }>;
        where: object;
      }> = [
        {
          name: "photo",
          file: (service) => service.reportPhoto(photoId, reporterId, dto),
          where: { reporterId, targetType: ReportTargetType.PHOTO, photoId },
        },
        {
          name: "member",
          file: (service) => service.reportMember(eventId, subjectId, reporterId, dto),
          where: { reporterId, targetType: ReportTargetType.MEMBER, reportedUserId: subjectId },
        },
        {
          name: "event",
          file: (service) => service.reportEvent(eventId, reporterId, dto),
          where: { reporterId, targetType: ReportTargetType.EVENT, eventId },
        },
      ];

      for (const race of races) {
        const atInsert = meeting(2, 200);
        const [first, second] = await Promise.all([
          race.file(reportsOn(a, atInsert)),
          race.file(reportsOn(b, atInsert)),
        ]);

        const rows = await a.report.findMany({ where: race.where, include: { evidence: true } });
        // One row and one snapshot, and both callers hold it: the one that lost gets the winner's report back.
        expect(rows).toHaveLength(1);
        expect(rows[0].evidence).not.toBeNull();
        expect([race.name, first.id]).toEqual([race.name, rows[0].id]);
        expect([race.name, second.id]).toEqual([race.name, rows[0].id]);
        expect(await a.reportEvidence.count({ where: { reportId: rows[0].id } })).toBe(1);

        await a.report.deleteMany({ where: { reporterId } });
      }
    });
  });

  describe("liftReviewWhenEventReportsSettled", () => {
    /** True once a statement that wants an Event row lock is waiting on another transaction. */
    const eventLockIsWaited = async () => {
      const [{ waiting }] = await a.$queryRaw<{ waiting: bigint }[]>`
        SELECT count(*) AS "waiting" FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query ILIKE '%FROM "Event"%FOR UPDATE%'`;
      return waiting > 0n;
    };

    it("counts an event report that commits before the review lift takes the row lock, keeping the review", async () => {
      const underReviewAt = new Date("2026-03-04T05:06:07.000Z");
      await a.event.update({ where: { id: reviewEventId }, data: { underReviewAt } });
      const first = await createMember(reviewEventId);
      const second = await createMember(reviewEventId);
      const lastOpen = await insertReport({
        reporterId: first,
        eventId: reviewEventId,
        targetType: ReportTargetType.EVENT,
        queue: ReportQueue.PLATFORM,
      });

      // A second member's report of the event: inserted, not yet committed. Its foreign key holds a key-share lock on the event row.
      const inserted = deferred();
      const commit = deferred();
      const filing = b.$transaction(
        async (tx) => {
          await tx.report.create({
            data: {
              reporterId: second,
              eventId: reviewEventId,
              targetType: ReportTargetType.EVENT,
              reason: ReportReason.OTHER,
              eventTitle: "Moderation",
              queue: ReportQueue.PLATFORM,
            },
          });
          inserted.resolve();
          await commit.promise;
        },
        { timeout: 30_000 },
      );
      await inserted.promise;

      // The platform dismisses the last open report it knew of, then lifts.
      let lifted = false;
      const lifting = a
        .$transaction(
          async (tx) => {
            await tx.report.update({
              where: { id: lastOpen.id },
              data: {
                status: ReportStatus.DISMISSED,
                resolvedAt: new Date(),
                closedReason: ReportClosedReason.DISMISSED,
                closedByRole: ReportActorRole.PLATFORM,
              },
            });
            return liftReviewWhenEventReportsSettled(tx, reviewEventId);
          },
          { timeout: 30_000 },
        )
        .finally(() => {
          lifted = true;
        });

      // The lift must be queued behind the filing; without the row lock it finishes at once and the loop ends.
      const deadline = Date.now() + 10_000;
      while (!lifted && !(await eventLockIsWaited()) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      commit.resolve();
      const [liftedFrom] = await Promise.all([lifting, filing]);

      expect(liftedFrom).toBeNull();
      expect((await a.event.findUniqueOrThrow({ where: { id: reviewEventId } })).underReviewAt).toEqual(underReviewAt);
      expect(await a.report.count({ where: { eventId: reviewEventId, status: ReportStatus.OPEN } })).toBe(1);
    });
  });

  describe("scrubDeletedSubjectUsernames", () => {
    const evidenceService = () =>
      new EvidenceService(a as never, {} as never, {} as never, quietLogger() as never, {} as never);

    it("scrubs usernames of deleted subjects except under a running child-safety or law-enforcement hold, in SQL", async () => {
      const now = new Date("2026-06-15T12:00:00.000Z");
      const running = new Date("2026-06-16T12:00:00.000Z");
      const lapsed = new Date("2026-06-14T12:00:00.000Z");
      const gone = () => randomUUID();
      const cases: Array<{
        name: string;
        hold?: { holdReason: ReportHoldReason; holdUntil: Date | null };
        subjectUserId: string;
        username: string | null;
        kept: boolean;
      }> = [
        { name: "no hold", subjectUserId: gone(), username: "nohold", kept: false },
        {
          name: "child safety, running",
          hold: { holdReason: ReportHoldReason.CHILD_SAFETY, holdUntil: running },
          subjectUserId: gone(),
          username: "childsafe",
          kept: true,
        },
        {
          name: "law enforcement, running",
          hold: { holdReason: ReportHoldReason.LAW_ENFORCEMENT, holdUntil: running },
          subjectUserId: gone(),
          username: "lawenforce",
          kept: true,
        },
        {
          name: "child safety, lapsed",
          hold: { holdReason: ReportHoldReason.CHILD_SAFETY, holdUntil: lapsed },
          subjectUserId: gone(),
          username: "childlapsed",
          kept: false,
        },
        {
          name: "law enforcement, lapsed",
          hold: { holdReason: ReportHoldReason.LAW_ENFORCEMENT, holdUntil: lapsed },
          subjectUserId: gone(),
          username: "lawlapsed",
          kept: false,
        },
        {
          name: "another reason, running",
          hold: { holdReason: ReportHoldReason.LEGAL, holdUntil: running },
          subjectUserId: gone(),
          username: "legalhold",
          kept: false,
        },
        {
          name: "intimate image hold, running",
          hold: { holdReason: ReportHoldReason.INTIMATE_IMAGE, holdUntil: running },
          subjectUserId: gone(),
          username: "intimatehold",
          kept: false,
        },
        {
          name: "child safety without an end date",
          hold: { holdReason: ReportHoldReason.CHILD_SAFETY, holdUntil: null },
          subjectUserId: gone(),
          username: "childnoend",
          kept: false,
        },
        { name: "subject account still there", subjectUserId: subjectId, username: "stillhere", kept: true },
        { name: "no username to scrub", subjectUserId: gone(), username: null, kept: true },
      ];

      const reportIds: string[] = [];
      for (const [index, entry] of cases.entries()) {
        const report = await insertReport({
          // Distinct reporter and subject pairs are not needed: the member index ignores a null reported user.
          reporterId: index % 2 === 0 ? reporterId : otherReporterId,
          eventId,
          ...entry.hold,
        });
        await a.reportEvidence.create({
          data: { reportId: report.id, subjectUserId: entry.subjectUserId, subjectUsername: entry.username },
        });
        reportIds.push(report.id);
      }

      const scrubbed = await evidenceService().scrubDeletedSubjectUsernames(now);

      const usernames = new Map(
        (await a.reportEvidence.findMany({ where: { reportId: { in: reportIds } } })).map((row) => [
          row.reportId,
          row.subjectUsername,
        ]),
      );
      const outcome = cases.map((entry, index) => ({
        name: entry.name,
        username: usernames.get(reportIds[index]),
      }));
      expect(outcome).toEqual(
        cases.map((entry) => ({ name: entry.name, username: entry.kept ? entry.username : null })),
      );
      expect(scrubbed).toBe(cases.filter((entry) => !entry.kept).length);
      // Nothing left to scrub: a second run changes no row.
      expect(await evidenceService().scrubDeletedSubjectUsernames(now)).toBe(0);
    });
  });

  describe("a report, what it tips over and its pushes, saved together", () => {
    /** The service on one client with the real notification queue; `atCount` runs after each count of the target's reports. */
    const reportsOn = (
      client: PrismaClient,
      { atCount, failToQueue = false }: { atCount?: () => Promise<void>; failToQueue?: boolean } = {},
    ) => {
      const gated = client.$extends({
        query: {
          report: {
            async count({ args, query }) {
              const counted = await query(args);
              await atCount?.();
              return counted;
            },
          },
          notification: {
            async createMany({ args, query }) {
              if (failToQueue) throw new Error("connection reset");
              return query(args);
            },
          },
        },
      });
      const kick = jest.fn();
      const service = new ReportsService(
        gated as never,
        new AbilityFactory(gated as never),
        new PhotoVisibilityService(gated as never),
        {} as never,
        {} as never,
        new EvidenceService(gated as never, {} as never, {} as never, quietLogger() as never, {} as never),
        new NotificationsService(
          gated as never,
          new NotificationPreferencesService(),
          { kick } as never,
          { get: () => undefined } as never,
        ),
        { getOrThrow: () => 20 } as never,
        quietLogger() as never,
      );
      return { service, kick };
    };
    const pushesTo = async (userId: string) =>
      (await a.notification.findMany({ where: { userId }, orderBy: { type: "asc" } })).map(({ type }) => type);
    const dto = { reason: ReportReason.OTHER };
    let organizerId: string;

    beforeAll(async () => {
      organizerId = await createMember(eventId, AccessLevel.ORGANIZER);
      // An event of four takes three OPEN reports to hide a photo, or to go under review.
      expect(await a.eventAccess.count({ where: { eventId } })).toBe(4);
    });

    afterEach(async () => {
      await a.notification.deleteMany({ where: { userId: organizerId } });
    });

    it("records the hide once, in one push, when the reports that hide it are filed at the same time", async () => {
      // The first of the three.
      await insertReport({
        reporterId: organizerId,
        eventId,
        targetType: ReportTargetType.PHOTO,
        photoId,
        reportedUserId: subjectId,
      });
      const atCount = meeting(2, 300);

      await Promise.all([
        reportsOn(a, { atCount }).service.reportPhoto(photoId, reporterId, dto),
        reportsOn(b, { atCount }).service.reportPhoto(photoId, otherReporterId, dto),
      ]);

      const tagged = await a.report.count({
        where: { photoId, escalationReasons: { has: ReportEscalation.HIDE_THRESHOLD_REACHED } },
      });
      expect(tagged).toBe(1);
      expect(await pushesTo(organizerId)).toEqual(["REPORT_TO_CHECK"]);
    });

    it("saves no report when its push can't be queued, and a retry saves both", async () => {
      const failing = reportsOn(a, { failToQueue: true });

      await expect(failing.service.reportPhoto(photoId, reporterId, dto)).rejects.toThrow("connection reset");
      expect(await a.report.count({ where: { photoId } })).toBe(0);
      expect(await a.reportEvidence.count({ where: { report: { photoId } } })).toBe(0);
      expect(failing.kick).not.toHaveBeenCalled();

      const retried = reportsOn(a);
      await retried.service.reportPhoto(photoId, reporterId, dto);
      expect(await a.report.count({ where: { photoId } })).toBe(1);
      expect(await pushesTo(organizerId)).toEqual(["REPORT_TO_CHECK"]);
      expect(retried.kick).toHaveBeenCalledTimes(1);
    });

    it("puts the event under review once when the reports that cause it are filed at the same time", async () => {
      const severe = { reason: ReportReason.VIOLENCE };
      // The first of the three.
      await insertReport({ reporterId: organizerId, eventId, targetType: ReportTargetType.EVENT, ...severe });

      await Promise.all([
        reportsOn(a).service.reportEvent(eventId, reporterId, severe),
        reportsOn(b).service.reportEvent(eventId, otherReporterId, severe),
      ]);

      expect((await a.event.findUniqueOrThrow({ where: { id: eventId } })).underReviewAt).not.toBeNull();
      const tagged = await a.report.count({
        where: { eventId, escalationReasons: { has: ReportEscalation.EVENT_UNDER_REVIEW } },
      });
      expect(tagged).toBe(1);
    });
  });

  describe("REMOVE_MEMBER on the last two organizers", () => {
    /** The service on one client, with both callers held at the organizer count until the other has read it too. */
    const platformOn = (client: PrismaClient, atCount: () => Promise<void>) =>
      new ReportsService(
        client.$extends({
          query: {
            eventAccess: {
              async count({ args, query }) {
                const counted = await query(args);
                await atCount();
                return counted;
              },
            },
          },
        }) as never,
        {} as never,
        {} as never,
        {} as never,
        { purgeObjects: jest.fn() } as never,
        { discardImages: jest.fn() } as never,
        { notify: jest.fn().mockResolvedValue(0), kick: jest.fn() } as never,
        { getOrThrow: () => 20 } as never,
        quietLogger() as never,
      );

    it("keeps one organizer when the platform removes both at the same time", async () => {
      const organizers = [
        await createMember(reviewEventId, AccessLevel.ORGANIZER),
        await createMember(reviewEventId, AccessLevel.ORGANIZER),
      ];
      const reports = await Promise.all(
        organizers.map((reportedUserId) =>
          insertReport({ reporterId, eventId: reviewEventId, reportedUserId, queue: ReportQueue.PLATFORM }),
        ),
      );
      const { id: moderatorId } = await createModerator(a, SUB_PREFIX);
      const atCount = meeting(2);

      const outcomes = await Promise.allSettled([
        platformOn(a, atCount).resolveAsPlatform(reports[0].id, moderatorId, "REMOVE_MEMBER"),
        platformOn(b, atCount).resolveAsPlatform(reports[1].id, moderatorId, "REMOVE_MEMBER"),
      ]);

      const refused = outcomes.filter((outcome) => outcome.status === "rejected");
      expect(refused).toHaveLength(1);
      expect(refused[0].reason).toMatchObject({ response: { code: "LAST_ORGANIZER" } });
      expect(await a.eventAccess.count({ where: { eventId: reviewEventId, accessLevel: "ORGANIZER" } })).toBe(1);
      expect(await a.report.count({ where: { eventId: reviewEventId, status: ReportStatus.OPEN } })).toBe(1);
    });
  });

  describe("reportStaleReports run by two instances", () => {
    const staleCheckOn = (
      client: PrismaClient,
      atWrite: () => Promise<void>,
      logger: ReturnType<typeof quietLogger>,
    ) => {
      // A meeting point before each alert is marked as sent: both runs have read the report as unannounced by then.
      const gated = client.$extends({
        query: {
          report: {
            async updateMany({ args, query }) {
              await atWrite();
              return query(args);
            },
          },
        },
      });
      return new ReportsService(
        gated as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { getOrThrow: () => 20 } as never,
        logger as never,
      );
    };

    it("sends one deadline alert when two stale-report checks run at the same time", async () => {
      const overdue = await insertReport({
        reporterId,
        eventId,
        targetType: ReportTargetType.PHOTO,
        photoId,
        reportedUserId: subjectId,
        reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
        queue: ReportQueue.PLATFORM,
        escalatedAt: new Date(),
        removalDueAt: new Date(Date.now() - 60 * 60 * 1000),
      });
      const atWrite = meeting(2);
      const first = quietLogger();
      const second = quietLogger();

      await Promise.all([
        staleCheckOn(a, atWrite, first).reportStaleReports(new Date()),
        staleCheckOn(b, atWrite, second).reportStaleReports(new Date()),
      ]);

      const alerts = [...first.warn.mock.calls, ...second.warn.mock.calls].filter(
        ([fields]) => fields.event === "report.removal_overdue" || fields.event === "report.removal_due_soon",
      );
      expect(alerts).toHaveLength(1);
      expect(alerts[0][0]).toMatchObject({ event: "report.removal_overdue", reportId: overdue.id });
    });
  });
});
