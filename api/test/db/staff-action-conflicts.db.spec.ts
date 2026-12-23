/**
 * Staff actions from a page that is no longer true, against a real Postgres
 * (docs/moderation.md §8): what another moderator did since is never
 * overwritten, and the same request twice is done once. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy),
 * holding no moderators. It creates its own users and events and deletes them
 * afterwards. S3, push notifications and the logger are stubs.
 */
import {
  AccessLevel,
  PlatformRole,
  Prisma,
  Report,
  ReportHoldReason,
  ReportReason,
  ReportTargetType,
} from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import { ChangedSinceShownException } from "src/common/errors/changed-since-shown.exception";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { EventLossDto } from "src/moderation/platform/dto/event-loss.dto";
import { coverVersionOf } from "src/moderation/platform/event-covers";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { PlatformUpholdService } from "src/moderation/platform/platform-uphold.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { ReportsService } from "src/moderation/reports.service";
import { hashProviderSub } from "src/users/deleted-provider-sub";
import { AbilityFactory } from "src/casl/ability.factory";
import {
  accountAsShown,
  addMember,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  eventAsShown,
  newClient,
  quietLogger,
  reportAsShown,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|conflicts|";
const DAY_MS = 24 * 60 * 60 * 1000;
const NEVER_REPORTED = { authorityReference: null, authorityReportedAt: null };

describeDbSuite("staff action conflicts")("staff actions from an old page, against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const s3 = { deleteObject: jest.fn().mockResolvedValue(undefined) };
  const evidence = new EvidenceService(
    prisma as never,
    s3 as never,
    { getOrThrow: () => 365 } as never,
    logger as never,
    { removeCopies: () => Promise.resolve([]), findReportsWithCopiesLeft: () => Promise.resolve([]) } as never,
  );
  const moderation = new PlatformModerationService(prisma as never, s3 as never, evidence, logger as never);

  const enforcement = new PlatformEnforcementService(
    prisma as never,
    s3 as never,
    evidence,
    {} as never,
    logger as never,
  );
  const reports = new ReportsService(
    prisma as never,
    new AbilityFactory(prisma as never),
    new PhotoVisibilityService(prisma as never),
    s3 as never,
    {} as never,
    evidence,
    { notify: jest.fn().mockResolvedValue(0), kick: jest.fn() } as never,
    { getOrThrow: () => 365 } as never,
    logger as never,
  );

  let eventId: string;
  let memberId: string;
  /** Three moderators who are no part of anything here. */
  let moderators: string[];
  let me: string;
  let someoneElse: string;

  const heldUntil = new Date(Date.now() + 100 * DAY_MS);
  const newReport = async (data: Partial<Prisma.ReportUncheckedCreateInput> = {}): Promise<Report> => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        targetType: ReportTargetType.MEMBER,
        reportedUserId: memberId,
        reason: ReportReason.OTHER,
        holdUntil: heldUntil,
        holdReason: "LEGAL",
        ...data,
      },
    });
    return reportAsShown(prisma, id);
  };
  const entriesOf = (reportId: string) => prisma.adminAuditEntry.findMany({ where: { reportId } });
  const eventEntries = () => prisma.adminAuditEntry.findMany({ where: { eventId, reportId: null } });
  const eventNow = () => prisma.event.findUniqueOrThrow({ where: { id: eventId } });
  const setEvent = (data: Prisma.EventUncheckedUpdateInput) => prisma.event.update({ where: { id: eventId }, data });

  /** A hold set from a page opened just before. */
  const hold = async (reportId: string, moderatorId: string, until: Date, reason: ReportHoldReason) =>
    moderation.setHold(reportId, moderatorId, until, reason, await reportAsShown(prisma, reportId));
  /** What a request ended with: "done", or the 409's `lastChange`. Anything else fails the test. */
  const answerTo = (request: Promise<unknown>): Promise<unknown> =>
    request.then(
      () => "done",
      (error: unknown) => {
        if (error instanceof ChangedSinceShownException) return { lastChange: error.lastChange };
        throw error;
      },
    );
  const changedBy = (userId: string, byCaller = false) => ({
    lastChange: {
      at: expect.any(Date) as Date,
      by: { id: userId, name: expect.any(String) as string, username: expect.any(String) as string },
      byCaller,
    },
  });
  const unknownChange = { lastChange: null };
  const leaveOnlyMe = () =>
    prisma.user.updateMany({ where: { id: { in: moderators.slice(1) } }, data: { platformRole: null } });

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    // Another suite's leftover would count as a moderator who can act.
    expect(await prisma.user.count({ where: { platformRole: { not: null } } })).toBe(0);
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    eventId = await createEvent(prisma);
    await addMember(prisma, eventId, await createUser(prisma, SUB_PREFIX), AccessLevel.ORGANIZER);
    memberId = await createUser(prisma, SUB_PREFIX);
    moderators = [];
    for (let i = 0; i < 3; i++) {
      const id = await createUser(prisma, SUB_PREFIX);
      await prisma.user.update({ where: { id }, data: { platformRole: PlatformRole.MODERATOR } });
      moderators.push(id);
    }
    [me, someoneElse] = moderators;
  });

  afterEach(() => cleanUp(prisma, [eventId], SUB_PREFIX));
  afterAll(() => prisma.$disconnect());

  describe("releasing a hold", () => {
    const release = (page: Report, moderatorId = me) => moderation.releaseHold(page.id, moderatorId, page);

    it("keeps a hold that another moderator made longer, and says who did", async () => {
      const page = await newReport();
      const longer = new Date(Date.now() + 500 * DAY_MS);
      await hold(page.id, someoneElse, longer, "LAW_ENFORCEMENT");

      expect(await answerTo(release(page))).toEqual(changedBy(someoneElse));

      expect(await reportAsShown(prisma, page.id)).toMatchObject({ holdUntil: longer, holdReason: "LAW_ENFORCEMENT" });
      expect(await entriesOf(page.id)).toMatchObject([{ action: "REPORT_HOLD_SET", actorId: someoneElse }]);
    });

    it("keeps the copy of an intimate image when the report was closed since", async () => {
      const page = await newReport({
        targetType: ReportTargetType.PHOTO,
        reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
        evidence: { create: { evidenceS3Key: "evidence/db-test/photo", sha256: "a".repeat(64) } },
      });
      await prisma.report.update({
        where: { id: page.id },
        data: { status: "ACTIONED", closedReason: "PHOTO_REMOVED", closedByRole: "PLATFORM", resolvedAt: new Date() },
      });

      // Closed by a verdict on another report of the same photo, so nothing says who did it.
      expect(await answerTo(release(page))).toEqual(unknownChange);
      expect(s3.deleteObject).not.toHaveBeenCalled();

      expect(await answerTo(release(await reportAsShown(prisma, page.id)))).toBe("done");
      expect(s3.deleteObject).toHaveBeenCalledTimes(1);
    });

    it("says who upheld the report since", async () => {
      const page = await newReport({ reason: ReportReason.CHILD_SAFETY, queue: "PLATFORM" });
      await prisma.user.update({ where: { id: memberId }, data: { suspendedAt: new Date() } });
      await new PlatformUpholdService(prisma as never, logger as never).uphold(page.id, someoneElse);

      expect(await answerTo(release(page))).toEqual(changedBy(someoneElse));
    });

    it("is refused when the report went to the authorities since", async () => {
      const page = await newReport({ holdUntil: new Date(Date.now() + 1000 * DAY_MS), holdReason: "LAW_ENFORCEMENT" });
      await moderation.recordAuthorityReport(page.id, someoneElse, "CT-1", NEVER_REPORTED);

      // The hold itself is the same: it was longer already.
      expect((await reportAsShown(prisma, page.id)).holdUntil).toEqual(page.holdUntil);
      expect(await answerTo(release(page))).toEqual(changedBy(someoneElse));
    });

    it("tells a moderator who changed it in another tab that it was them", async () => {
      const page = await newReport();
      await hold(page.id, me, new Date(Date.now() + 200 * DAY_MS), "LEGAL");

      expect(await answerTo(release(page))).toEqual(changedBy(me, true));
    });

    it("answers a request that arrives twice as done, and records it once", async () => {
      const page = await newReport();

      expect(await answerTo(release(page))).toBe("done");
      expect(await answerTo(release(page))).toBe("done");

      expect(await entriesOf(page.id)).toMatchObject([{ action: "REPORT_HOLD_RELEASED", actorId: me }]);
      expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it("answers it as done even when the report was closed in between", async () => {
      const page = await newReport();
      await release(page);
      await prisma.report.update({ where: { id: page.id }, data: { status: "DISMISSED", resolvedAt: new Date() } });

      expect(await answerTo(release(page))).toBe("done");
    });

    it("doesn't take a hold set after the first release for a repeat", async () => {
      const page = await newReport();
      await release(page);
      await hold(page.id, someoneElse, heldUntil, "LAW_ENFORCEMENT");

      expect(await answerTo(release(page))).toEqual(changedBy(someoneElse));
      expect((await reportAsShown(prisma, page.id)).holdUntil).toEqual(heldUntil);
    });

    it("lets one of three moderators do it at the same moment, and tells the others who", async () => {
      const page = await newReport();

      const answers = await Promise.all(moderators.map((moderatorId) => answerTo(release(page, moderatorId))));

      const [entry, ...others] = await entriesOf(page.id);
      expect(others).toEqual([]);
      expect(answers).toEqual(moderators.map((id) => (id === entry.actorId ? "done" : changedBy(entry.actorId))));
    });

    it("records the same moderator's requests at the same moment once", async () => {
      const page = await newReport();

      expect(await Promise.all([1, 2, 3].map(() => answerTo(release(page))))).toEqual(["done", "done", "done"]);

      expect(await entriesOf(page.id)).toHaveLength(1);
    });

    it("never names who acted on a report about the moderator, when they may handle it themselves", async () => {
      const page = await newReport({ reportedUserId: me });
      await hold(page.id, someoneElse, new Date(Date.now() + 200 * DAY_MS), "LEGAL");

      // While another moderator can act, they don't even learn that something changed.
      await expect(release(page)).rejects.toMatchObject({
        code: "CANNOT_HANDLE_OWN_REPORT",
      } satisfies Partial<ApiException>);

      await prisma.user.updateMany({ where: { id: { in: moderators.slice(1) } }, data: { platformRole: null } });
      expect(await answerTo(release(page))).toEqual(unknownChange);
    });

    it("gives no name for a moderator whose account is being deleted", async () => {
      const page = await newReport();
      await hold(page.id, someoneElse, new Date(Date.now() + 200 * DAY_MS), "LEGAL");
      await prisma.user.update({ where: { id: someoneElse }, data: { deletionStartedAt: new Date() } });

      expect(await answerTo(release(page))).toMatchObject({
        lastChange: { by: { id: someoneElse, name: null, username: null } },
      });
    });
  });

  describe("setting a hold", () => {
    const inDays = (days: number) => new Date(Date.now() + days * DAY_MS);
    const set = (page: Report, until: Date, moderatorId = me, reason: ReportHoldReason = "LEGAL") =>
      moderation.setHold(page.id, moderatorId, until, reason, page);

    it("doesn't shorten a hold that another moderator made longer, and says who did", async () => {
      const page = await newReport();
      const longer = inDays(500);
      await hold(page.id, someoneElse, longer, "LAW_ENFORCEMENT");

      expect(await answerTo(set(page, inDays(30)))).toEqual(changedBy(someoneElse));

      expect(await reportAsShown(prisma, page.id)).toMatchObject({ holdUntil: longer, holdReason: "LAW_ENFORCEMENT" });
    });

    it("shortens a hold on purpose, from a page that shows it", async () => {
      const page = await newReport();
      const sooner = inDays(1);

      expect(await answerTo(set(page, sooner))).toBe("done");
      expect((await reportAsShown(prisma, page.id)).holdUntil).toEqual(sooner);
    });

    it("doesn't put back a hold that was released since", async () => {
      const page = await newReport();
      await moderation.releaseHold(page.id, someoneElse, page);

      expect(await answerTo(set(page, inDays(300)))).toEqual(changedBy(someoneElse));
      expect((await reportAsShown(prisma, page.id)).holdUntil).toBeNull();
    });

    it("is refused when the report was closed since", async () => {
      const page = await newReport();
      await reports.resolveAsPlatform(page.id, someoneElse, "DISMISS");

      expect(await answerTo(set(page, inDays(300)))).toEqual(changedBy(someoneElse));
    });

    it("answers a request that arrives twice as done, and records it once", async () => {
      const page = await newReport();
      const until = inDays(300);

      expect(await answerTo(set(page, until))).toBe("done");
      expect(await answerTo(set(page, until))).toBe("done");

      expect(await entriesOf(page.id)).toMatchObject([{ action: "REPORT_HOLD_SET", actorId: me }]);
      expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it("does nothing when the page already showed that hold", async () => {
      const page = await newReport();

      expect(await answerTo(set(page, page.holdUntil!, me, page.holdReason!))).toBe("done");
      expect(await entriesOf(page.id)).toEqual([]);
    });

    it("doesn't take another moderator's identical hold for its own", async () => {
      const page = await newReport();
      const until = inDays(300);
      await set(page, until, someoneElse);

      expect(await answerTo(set(page, until))).toEqual(changedBy(someoneElse));
    });

    it("lets one of three moderators do it at the same moment, and tells the others who", async () => {
      const page = await newReport();

      const answers = await Promise.all(moderators.map((id, i) => answerTo(set(page, inDays(100 + i), id))));

      const [entry, ...others] = await entriesOf(page.id);
      expect(others).toEqual([]);
      expect(answers).toEqual(moderators.map((id) => (id === entry.actorId ? "done" : changedBy(entry.actorId))));
    });

    it("records the same moderator's requests at the same moment once", async () => {
      const page = await newReport();
      const until = inDays(300);

      expect(await Promise.all([1, 2, 3].map(() => answerTo(set(page, until))))).toEqual(["done", "done", "done"]);

      expect(await entriesOf(page.id)).toHaveLength(1);
    });
  });

  describe("recording an authority report", () => {
    const sentAt = new Date("2026-12-01T10:00:00.000Z");
    const record = (page: Report, reference: string, submittedAt?: Date, moderatorId = me) =>
      moderation.recordAuthorityReport(page.id, moderatorId, reference, page, submittedAt);

    it("never overwrites a number the page didn't show, and doesn't give it away", async () => {
      const page = await newReport();
      await record(page, "CT-FIRST", sentAt, someoneElse);

      const answer = await answerTo(record(page, "CT-SECOND", sentAt));

      expect(answer).toEqual(changedBy(someoneElse));
      expect(JSON.stringify(answer)).not.toContain("CT-");
      expect((await reportAsShown(prisma, page.id)).authorityReference).toBe("CT-FIRST");
      expect(await entriesOf(page.id)).toHaveLength(1);
    });

    it("replaces the number the page showed, and records that one was replaced", async () => {
      const page = await newReport();
      await record(page, "CT-TYPO", sentAt, someoneElse);

      expect(await answerTo(record(await reportAsShown(prisma, page.id), "CT-RIGHT", sentAt))).toBe("done");

      expect((await reportAsShown(prisma, page.id)).authorityReference).toBe("CT-RIGHT");
      const entries = await prisma.adminAuditEntry.findMany({
        where: { reportId: page.id },
        orderBy: { createdAt: "asc" },
      });
      expect(entries.map(({ details }) => details)).toMatchObject([
        { referenceReplaced: false },
        { referenceReplaced: true },
      ]);
      expect(JSON.stringify(entries)).not.toContain("CT-");
    });

    it("doesn't call a new date for the same number a replaced number", async () => {
      const page = await newReport();
      await record(page, "CT-1", sentAt);

      await record(await reportAsShown(prisma, page.id), "CT-1", new Date("2026-12-02T10:00:00.000Z"));

      expect((await entriesOf(page.id)).map(({ details }) => details)).toMatchObject([
        { referenceReplaced: false },
        { referenceReplaced: false },
      ]);
    });

    it.each([
      ["with its date", sentAt],
      ["without a date", undefined],
    ])("answers a request that arrives twice %s as done, and records it once", async (_, submittedAt) => {
      const page = await newReport();

      await record(page, "CT-1", submittedAt);
      const first = await reportAsShown(prisma, page.id);
      expect(await answerTo(record(page, "CT-1", submittedAt))).toBe("done");

      expect(await reportAsShown(prisma, page.id)).toEqual(first);
      expect(await entriesOf(page.id)).toHaveLength(1);
    });

    it("records nothing when what is recorded is sent again from a new page", async () => {
      const page = await newReport();
      await record(page, "CT-1", sentAt, someoneElse);

      expect(await answerTo(record(await reportAsShown(prisma, page.id), "CT-1", sentAt))).toBe("done");

      expect(await entriesOf(page.id)).toHaveLength(1);
    });

    it("keeps one of three numbers recorded at the same moment, and tells the others who was first", async () => {
      const page = await newReport();

      const answers = await Promise.all(
        moderators.map((moderatorId) => answerTo(record(page, `CT-${moderatorId}`, sentAt, moderatorId))),
      );

      const [entry, ...others] = await entriesOf(page.id);
      expect(others).toEqual([]);
      expect((await reportAsShown(prisma, page.id)).authorityReference).toBe(`CT-${entry.actorId}`);
      expect(answers).toEqual(moderators.map((id) => (id === entry.actorId ? "done" : changedBy(entry.actorId))));
    });
  });

  type Page = Awaited<ReturnType<typeof eventAsShown>>;
  const anHourAgo = () => new Date(Date.now() - DAY_MS / 24);
  const restore = (page: Page, moderatorId = me) => enforcement.restoreEvent(eventId, moderatorId, page);
  const endReview = (page: Page, moderatorId = me) => moderation.liftReview(eventId, moderatorId, page);

  describe.each([
    ["restoring an event", "RESTORE", restore, "EVENT_RESTORED"],
    ["ending a review", "END_REVIEW", endReview, "EVENT_REVIEW_LIFTED"],
  ] as const)("%s", (_, decision, act, action) => {
    const page = () => eventAsShown(prisma, eventId, decision);

    beforeEach(async () => {
      await setEvent({ underReviewAt: anHourAgo(), galleryOpensAt: new Date(Date.now() - 2 * DAY_MS) });
      await createPhoto(prisma, eventId, memberId);
    });

    it("is refused when the gallery closed since, so no photo goes without a warning", async () => {
      const old = await page();
      expect(old.loss).toEqual({ photos: 0, event: false });
      await setEvent({ galleryClosesAt: anHourAgo() });

      expect(await answerTo(act(old))).toEqual(unknownChange);
      expect((await eventNow()).underReviewAt).not.toBeNull();
      expect(await eventEntries()).toEqual([]);

      const fresh = await page();
      expect(fresh.loss).toEqual({ photos: 1, event: false });
      expect(await answerTo(act(fresh))).toBe("done");
    });

    it("is refused when the last member left since: the whole event would go", async () => {
      const old = await page();
      await prisma.eventAccess.deleteMany({ where: { eventId } });

      expect(await answerTo(act(old))).toEqual(unknownChange);
      expect(await answerTo(act(await page()))).toBe("done");
    });

    it("goes on when less would be lost than the page said", async () => {
      await createPhoto(prisma, eventId, memberId);
      await setEvent({ galleryClosesAt: anHourAgo() });
      const old = await page();
      expect(old.loss.photos).toBe(2);
      await prisma.photo.delete({ where: { id: (await prisma.photo.findFirstOrThrow({ where: { eventId } })).id } });

      expect(await answerTo(act(old))).toBe("done");
    });

    it("lets one of three moderators do it at the same moment, and records it once", async () => {
      const old = await page();

      const answers = await Promise.all(moderators.map((moderatorId) => answerTo(act(old, moderatorId))));

      const [entry, ...others] = await eventEntries();
      expect(others).toEqual([]);
      expect(entry.action).toBe(action);
      expect(answers).toEqual(moderators.map((id) => (id === entry.actorId ? "done" : changedBy(entry.actorId))));
    });

    it("answers the same moderator's requests at the same moment as done, and records them once", async () => {
      const old = await page();

      expect(await Promise.all([1, 2, 3].map(() => answerTo(act(old))))).toEqual(["done", "done", "done"]);

      expect(await eventEntries()).toHaveLength(1);
    });

    it("leaves a review that started after the page was opened", async () => {
      const old = await page();
      const newer = new Date();
      await setEvent({ underReviewAt: newer });

      expect(await answerTo(act(old))).toEqual(unknownChange);
      expect((await eventNow()).underReviewAt).toEqual(newer);
    });

    it("says who ended the review by dismissing its last report", async () => {
      const report = await newReport({ targetType: ReportTargetType.EVENT, reportedUserId: null });
      const old = await page();
      await reports.resolveAsPlatform(report.id, someoneElse, "DISMISS");

      expect(await answerTo(act(old))).toEqual(changedBy(someoneElse));
    });

    it("keeps to itself who dismissed a report on a cover the moderator had set", async () => {
      const report = await newReport({
        targetType: ReportTargetType.EVENT,
        reportedUserId: null,
        evidence: { create: { objectS3Key: "event-covers/db-test", subjectUserId: me } },
      });
      const old = await page();
      await reports.resolveAsPlatform(report.id, someoneElse, "DISMISS");
      // Until then the event is another moderator's to decide.
      await leaveOnlyMe();

      expect(await answerTo(act(old))).toEqual(unknownChange);
    });
  });

  describe("restoring an event with reports about it", () => {
    const report = (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) =>
      newReport({ targetType: ReportTargetType.EVENT, reportedUserId: null, ...data });
    const page = () => eventAsShown(prisma, eventId, "RESTORE");
    const close = (id: string) =>
      prisma.report.update({
        where: { id },
        data: { status: "DISMISSED", closedReason: "DISMISSED", closedByRole: "PLATFORM", resolvedAt: new Date() },
      });
    const openReports = () => prisma.report.count({ where: { eventId, status: "OPEN" } });

    beforeEach(() => setEvent({ suspendedAt: anHourAgo(), underReviewAt: anHourAgo() }));

    it("is refused when another one was filed since, so none is dismissed unread", async () => {
      await report({ createdAt: anHourAgo() });
      const old = await page();
      const { createdAt } = await report();

      expect(await answerTo(restore(old))).toEqual(unknownChange);
      expect(await openReports()).toBe(2);
      expect((await eventNow()).suspendedAt).not.toBeNull();
      expect(await eventEntries()).toEqual([]);

      const fresh = await page();
      expect(fresh.newestEventReportAt).toEqual(createdAt);
      expect(await answerTo(restore(fresh))).toBe("done");
      expect(await openReports()).toBe(0);
    });

    it("is refused when the first one was filed since", async () => {
      const old = await page();
      expect(old.newestEventReportAt).toBeNull();
      await report();

      expect(await answerTo(restore(old))).toEqual(unknownChange);
    });

    it("is refused when one was closed and one was filed since, which leaves as many as before", async () => {
      const { id } = await report({ createdAt: anHourAgo() });
      const old = await page();
      await close(id);
      await report();

      expect(await answerTo(restore(old))).toEqual(unknownChange);
    });

    it("goes on when there are fewer than the page showed, or a new one that it leaves open", async () => {
      await report({ createdAt: anHourAgo() });
      const { id } = await report();
      const old = await page();
      await close(id);
      await report({ reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE });
      await newReport();

      expect(await answerTo(restore(old))).toBe("done");
      expect(await openReports()).toBe(2);
    });

    it("waits for a report that is being filed at the same moment, and is refused then", async () => {
      const old = await page();
      let answer: Promise<unknown> | undefined;
      await prisma.$transaction(async (tx) => {
        await tx.report.create({
          data: { eventId, eventTitle: "Db test", targetType: ReportTargetType.EVENT, reason: ReportReason.OTHER },
        });
        answer = answerTo(restore(old));
        await new Promise((resolve) => setTimeout(resolve, 300));
      });

      expect(await answer).toEqual(unknownChange);
      expect(await openReports()).toBe(1);
    });
  });

  describe("restoring a suspended event", () => {
    it("is refused when it was suspended again since, and says by whom", async () => {
      await setEvent({ suspendedAt: anHourAgo() });
      const old = await eventAsShown(prisma, eventId, "RESTORE");
      await restore(old, someoneElse);
      await enforcement.suspendEvent(eventId, moderators[2]);

      expect(await answerTo(restore(old))).toEqual(changedBy(moderators[2]));
      expect((await eventNow()).suspendedAt).not.toBeNull();
    });

    it("names nobody when the event was suspended with an account", async () => {
      await setEvent({ suspendedAt: anHourAgo() });
      const old = await eventAsShown(prisma, eventId, "RESTORE");
      await restore(old, someoneElse);
      await setEvent({ suspendedAt: new Date() });

      expect(await answerTo(restore(old))).toEqual(unknownChange);
    });
  });

  describe("suspending an event", () => {
    const suspend = (moderatorId = me, loss?: EventLossDto) => enforcement.suspendEvent(eventId, moderatorId, loss);

    it("suspends it once when three moderators do it at the same moment, and all of them get what they wanted", async () => {
      expect(await Promise.all(moderators.map((id) => answerTo(suspend(id))))).toEqual(["done", "done", "done"]);

      expect(await eventEntries()).toMatchObject([{ action: "EVENT_SUSPENDED" }]);
    });

    it("keeps the time of the first suspension, which its gallery is given back from", async () => {
      await suspend(someoneElse);
      const { suspendedAt } = await eventNow();
      await suspend();

      expect((await eventNow()).suspendedAt).toEqual(suspendedAt);
    });

    it("is refused when it would delete an event nobody is in, unless the page said so", async () => {
      await newReport({ targetType: ReportTargetType.EVENT, reportedUserId: null });
      const old = (await eventAsShown(prisma, eventId, "SUSPEND")).loss;
      await prisma.eventAccess.deleteMany({ where: { eventId } });

      expect(await answerTo(suspend(me, old))).toEqual(unknownChange);
      // From a report's page, which knows nothing of the event.
      expect(await answerTo(suspend())).toEqual(unknownChange);
      expect((await eventNow()).suspendedAt).toBeNull();
      expect(await prisma.report.count({ where: { eventId, status: "OPEN" } })).toBe(1);

      const { loss } = await eventAsShown(prisma, eventId, "SUSPEND");
      expect(loss).toEqual({ photos: 0, event: true });
      expect(await answerTo(suspend(me, loss))).toBe("done");
    });
  });

  describe("suspending an account and lifting its suspension", () => {
    const accountEntries = () => prisma.adminAuditEntry.findMany({ where: { targetUserId: memberId } });
    const suspendedAtNow = async () => (await accountAsShown(prisma, memberId)).suspendedAt;
    const lift = (page: { suspendedAt: Date | null }, moderatorId = me) =>
      enforcement.unsuspendUser(memberId, moderatorId, page);

    it("suspends it once when three moderators do it at the same moment", async () => {
      const suspendAll = moderators.map((id) => answerTo(enforcement.suspendUser(memberId, id)));

      expect(await Promise.all(suspendAll)).toEqual(["done", "done", "done"]);
      expect(await accountEntries()).toMatchObject([{ action: "ACCOUNT_SUSPENDED" }]);
    });

    it("keeps a suspension given since the page was opened, and says who gave it", async () => {
      await enforcement.suspendUser(memberId, someoneElse);
      const old = await accountAsShown(prisma, memberId);
      await lift(old, someoneElse);
      await enforcement.suspendUser(memberId, moderators[2]);

      expect(await answerTo(lift(old))).toEqual(changedBy(moderators[2]));
      expect(await suspendedAtNow()).not.toBeNull();
    });

    it("keeps it also when the account was deleted since, and lifts the one a page showed", async () => {
      await enforcement.suspendUser(memberId, someoneElse);
      const old = await accountAsShown(prisma, memberId);
      await lift(old, someoneElse);
      await enforcement.suspendUser(memberId, moderators[2]);
      const page = await accountAsShown(prisma, memberId);
      const { providerSub } = await prisma.user.findUniqueOrThrow({ where: { id: memberId } });
      const providerSubHash = hashProviderSub(providerSub);
      const tombstone = () => prisma.deletedProviderSub.findUniqueOrThrow({ where: { providerSubHash } });
      await prisma.deletedProviderSub.create({ data: { providerSubHash, formerUserId: memberId, ...page } });
      await prisma.user.delete({ where: { id: memberId } });

      try {
        expect(await answerTo(lift(old))).toEqual(changedBy(moderators[2]));
        expect((await tombstone()).suspendedAt).toEqual(page.suspendedAt);
        expect(await answerTo(lift(page))).toBe("done");
        expect((await tombstone()).suspendedAt).toBeNull();
        // The browser sent it again.
        expect(await answerTo(lift(page))).toBe("done");
      } finally {
        await prisma.deletedProviderSub.delete({ where: { providerSubHash } });
      }
    });

    it("names nobody for a suspension the account brought along from a deleted one", async () => {
      await prisma.user.update({ where: { id: memberId }, data: { suspendedAt: anHourAgo() } });

      expect(await answerTo(lift({ suspendedAt: null }))).toEqual(unknownChange);
    });

    it("lets one of three moderators lift it at the same moment, and tells the others who", async () => {
      await prisma.user.update({ where: { id: memberId }, data: { suspendedAt: anHourAgo() } });
      const page = await accountAsShown(prisma, memberId);

      const answers = await Promise.all(moderators.map((id) => answerTo(lift(page, id))));

      const [entry, ...others] = await accountEntries();
      expect(others).toEqual([]);
      expect(answers).toEqual(moderators.map((id) => (id === entry.actorId ? "done" : changedBy(entry.actorId))));
    });

    it("answers the same moderator's requests at the same moment as done, and records them once", async () => {
      await prisma.user.update({ where: { id: memberId }, data: { suspendedAt: anHourAgo() } });
      const page = await accountAsShown(prisma, memberId);

      expect(await Promise.all([1, 2, 3].map(() => answerTo(lift(page))))).toEqual(["done", "done", "done"]);
      expect(await accountEntries()).toHaveLength(1);
      expect(await suspendedAtNow()).toBeNull();
    });
  });

  describe("fixing an event's title", () => {
    const edit = (to: string, from: string, moderatorId = me) =>
      enforcement.editEvent(eventId, moderatorId, to, { title: from });

    beforeEach(() => setEvent({ title: "Rude title", description: "Rude words" }));

    it("keeps a title that an organizer changed since", async () => {
      await setEvent({ title: "Lake weekend" });

      expect(await answerTo(edit("Event", "Rude title"))).toEqual(unknownChange);
      expect((await eventNow()).title).toBe("Lake weekend");
      expect(await eventEntries()).toEqual([]);
    });

    it("changes the title although the description changed since", async () => {
      await setEvent({ description: "Bring a dish" });

      expect(await answerTo(edit("Event", "Rude title"))).toBe("done");
      expect(await eventNow()).toMatchObject({ title: "Event", description: "Bring a dish" });
      expect(await eventEntries()).toMatchObject([{ details: { titleChanged: true } }]);
    });

    it("answers a request that arrives twice as done, and records it once", async () => {
      const again = () => answerTo(edit("Event", "Rude title"));

      expect(await Promise.all([again(), again(), again()])).toEqual(["done", "done", "done"]);
      expect(await eventEntries()).toHaveLength(1);
    });

    it("lets one of three moderators do it, and names nobody: an organizer may have done it too", async () => {
      const answers = await Promise.all(moderators.map((id, i) => answerTo(edit(`Event ${i}`, "Rude title", id))));

      const [entry, ...others] = await eventEntries();
      expect(others).toEqual([]);
      expect(answers).toEqual(moderators.map((id) => (id === entry.actorId ? "done" : unknownChange)));
    });

    it("records nothing when the title already is what was asked", async () => {
      expect(await answerTo(edit("Rude title", "Rude title"))).toBe("done");
      expect(await eventEntries()).toEqual([]);
    });
  });

  describe("removing a cover", () => {
    const shown = "event-covers/db-test/shown";
    const newer = "event-covers/db-test/newer";
    const remove = (moderatorId = me) => enforcement.removeCover(eventId, moderatorId, coverVersionOf(shown)!);

    beforeEach(() => setEvent({ coverS3Key: shown }));

    it("keeps a cover that an organizer uploaded since, and deletes no image", async () => {
      await setEvent({ coverS3Key: newer });

      expect(await answerTo(remove())).toEqual(unknownChange);
      expect((await eventNow()).coverS3Key).toBe(newer);
      expect(s3.deleteObject).not.toHaveBeenCalled();
      expect(await eventEntries()).toEqual([]);
    });

    it("answers a request that arrives twice as done, and records it once", async () => {
      expect(await Promise.all([1, 2, 3].map(() => answerTo(remove())))).toEqual(["done", "done", "done"]);

      expect((await eventNow()).coverS3Key).toBeNull();
      expect(await eventEntries()).toHaveLength(1);
      expect(JSON.stringify(await eventEntries())).not.toContain(shown);
    });

    it("leaves a cover uploaded after the first request to a second one", async () => {
      await remove();
      await setEvent({ coverS3Key: newer });

      expect(await answerTo(remove())).toBe("done");
      expect((await eventNow()).coverS3Key).toBe(newer);
    });

    it("doesn't take their removal of an earlier cover for that of a later one", async () => {
      await remove();
      await setEvent({ coverS3Key: newer });
      const second = coverVersionOf("event-covers/db-test/second")!;

      expect(await answerTo(enforcement.removeCover(eventId, me, second))).toEqual(unknownChange);
      expect((await eventNow()).coverS3Key).toBe(newer);
    });

    it("lets one of three moderators do it at the same moment, and tells the others who", async () => {
      const answers = await Promise.all(moderators.map((id) => answerTo(remove(id))));

      const [entry, ...others] = await eventEntries();
      expect(others).toEqual([]);
      expect(answers).toEqual(moderators.map((id) => (id === entry.actorId ? "done" : changedBy(entry.actorId))));
    });
  });

  describe("dismissing a report", () => {
    const dismiss = (page: Report, loss: EventLossDto | null, newestTargetReportAt: Date | null = page.createdAt) =>
      reports.resolveAsPlatform(page.id, me, "DISMISS", undefined, { loss, newestTargetReportAt });
    const newestShown = async (id: string) =>
      reports.newestTargetReportAt(
        await prisma.report.findUniqueOrThrow({ where: { id }, include: { evidence: true } }),
        me,
      );
    const statusOf = async (id: string) => (await reportAsShown(prisma, id)).status;
    const underReview = () =>
      setEvent({ underReviewAt: anHourAgo(), galleryOpensAt: new Date(Date.now() - 2 * DAY_MS) });
    const aboutTheEvent = { targetType: ReportTargetType.EVENT, reportedUserId: null };

    const photos = (count: number) => ({ photos: count, event: false });

    it.each([photos(0), null])("is refused when the page warned of %j and a photo would go now", async (warned) => {
      await underReview();
      await createPhoto(prisma, eventId, memberId);
      const report = await newReport(aboutTheEvent);
      await setEvent({ galleryClosesAt: anHourAgo() });

      expect(await answerTo(dismiss(report, warned))).toEqual(unknownChange);
      expect((await reportAsShown(prisma, report.id)).status).toBe("OPEN");

      expect(await answerTo(dismiss(report, photos(1)))).toBe("done");
    });

    it("is refused when the last member left since: the whole event would go, also without a photo", async () => {
      await underReview();
      const report = await newReport(aboutTheEvent);
      await prisma.eventAccess.deleteMany({ where: { eventId } });

      expect(await answerTo(dismiss(report, photos(0)))).toEqual(unknownChange);
      expect((await reportAsShown(prisma, report.id)).status).toBe("OPEN");

      expect(await answerTo(dismiss(report, { photos: 0, event: true }))).toBe("done");
    });

    it("goes on when fewer photos would go than the page warned of", async () => {
      await underReview();
      const report = await newReport(aboutTheEvent);

      expect(await answerTo(dismiss(report, photos(5)))).toBe("done");
    });

    it("holds the last moderator to what their page showed on a report about them too", async () => {
      await leaveOnlyMe();
      await setEvent({ galleryClosesAt: anHourAgo() });
      const photoId = await createPhoto(prisma, eventId, me);
      const onMyPhoto = { targetType: ReportTargetType.PHOTO, photoId, reportedUserId: me };
      const report = await newReport({ ...onMyPhoto, createdAt: anHourAgo() });
      const shown = await newestShown(report.id);
      expect(shown).toEqual(report.createdAt);
      expect(await answerTo(dismiss(report, photos(0), shown))).toEqual(unknownChange);
      const since = await newReport(onMyPhoto);

      // The other one waits for a verdict of its own, as every report about a moderator does, so it stops nobody.
      expect(await answerTo(dismiss(report, photos(1), shown))).toBe("done");
      expect([await statusOf(report.id), await statusOf(since.id)]).toEqual(["DISMISSED", "OPEN"]);
    });

    describe.each([ReportTargetType.PHOTO, ReportTargetType.MEMBER])("on a %s that others report too", (targetType) => {
      let onTarget: Partial<Prisma.ReportUncheckedCreateInput>;
      let old: Report;

      beforeEach(async () => {
        const photoId = targetType === ReportTargetType.PHOTO ? await createPhoto(prisma, eventId, memberId) : null;
        onTarget = { targetType, photoId };
        old = await newReport({ ...onTarget, createdAt: anHourAgo() });
      });

      it("is refused when another one was filed since, so none is dismissed unread", async () => {
        const shown = await newestShown(old.id);
        expect(shown).toEqual(old.createdAt);
        const since = await newReport(onTarget);

        expect(await answerTo(dismiss(old, photos(0), shown))).toEqual(unknownChange);
        expect([await statusOf(old.id), await statusOf(since.id)]).toEqual(["OPEN", "OPEN"]);
        expect(await entriesOf(old.id)).toEqual([]);

        expect(await newestShown(old.id)).toEqual(since.createdAt);
        expect(await answerTo(dismiss(old, photos(0), since.createdAt))).toBe("done");
        expect([await statusOf(old.id), await statusOf(since.id)]).toEqual(["DISMISSED", "DISMISSED"]);
        expect(await newestShown(old.id)).toBeNull();
      });

      it("goes on when the new one is about something else, or stays open", async () => {
        const others = [
          await newReport({ ...onTarget, reason: ReportReason.CHILD_SAFETY }),
          await newReport({ targetType: ReportTargetType.EVENT, reportedUserId: null }),
          await newReport({ reportedUserId: someoneElse }),
        ];

        expect(await answerTo(dismiss(old, photos(0)))).toBe("done");
        for (const { id } of others) expect(await statusOf(id)).toBe("OPEN");
      });

      it("goes on when the newest one was closed since", async () => {
        const newest = await newReport(onTarget);
        await prisma.report.update({
          where: { id: newest.id },
          data: { status: "DISMISSED", closedReason: "DISMISSED", closedByRole: "PLATFORM", resolvedAt: new Date() },
        });

        expect(await answerTo(dismiss(old, photos(0), newest.createdAt))).toBe("done");
      });
    });
  });
});
