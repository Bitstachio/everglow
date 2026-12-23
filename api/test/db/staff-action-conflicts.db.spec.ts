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
import { AccessLevel, PlatformRole, Prisma, Report, ReportReason, ReportTargetType } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import { ChangedSinceShownException } from "src/common/errors/changed-since-shown.exception";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import {
  addMember,
  cleanUp,
  createEvent,
  createUser,
  describeDbSuite,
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
      await moderation.setHold(page.id, someoneElse, longer, "LAW_ENFORCEMENT");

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

    it("is refused when the report went to the authorities since", async () => {
      const page = await newReport({ holdUntil: new Date(Date.now() + 1000 * DAY_MS), holdReason: "LAW_ENFORCEMENT" });
      await moderation.recordAuthorityReport(page.id, someoneElse, "CT-1", NEVER_REPORTED);

      // The hold itself is the same: it was longer already.
      expect((await reportAsShown(prisma, page.id)).holdUntil).toEqual(page.holdUntil);
      expect(await answerTo(release(page))).toEqual(changedBy(someoneElse));
    });

    it("tells a moderator who changed it in another tab that it was them", async () => {
      const page = await newReport();
      await moderation.setHold(page.id, me, new Date(Date.now() + 200 * DAY_MS), "LEGAL");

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
      await moderation.setHold(page.id, someoneElse, heldUntil, "LAW_ENFORCEMENT");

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
      await moderation.setHold(page.id, someoneElse, new Date(Date.now() + 200 * DAY_MS), "LEGAL");

      // While another moderator can act, they don't even learn that something changed.
      await expect(release(page)).rejects.toMatchObject({
        code: "CANNOT_HANDLE_OWN_REPORT",
      } satisfies Partial<ApiException>);

      await prisma.user.updateMany({ where: { id: { in: moderators.slice(1) } }, data: { platformRole: null } });
      expect(await answerTo(release(page))).toEqual(unknownChange);
    });

    it("gives no name for a moderator whose account is being deleted", async () => {
      const page = await newReport();
      await moderation.setHold(page.id, someoneElse, new Date(Date.now() + 200 * DAY_MS), "LEGAL");
      await prisma.user.update({ where: { id: someoneElse }, data: { deletionStartedAt: new Date() } });

      expect(await answerTo(release(page))).toMatchObject({
        lastChange: { by: { id: someoneElse, name: null, username: null } },
      });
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
});
