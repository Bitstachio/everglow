/**
 * Reading the permanent audit log against a real Postgres: its order, pages and
 * filters, what it says about people and events that are gone, and what it
 * keeps from a moderator (docs/moderation.md §8). Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards. Its entries
 * stay, since nothing may delete one, so each test asks for its own staff.
 */
import { randomUUID } from "node:crypto";
import {
  AccessLevel,
  AdminAuditAction,
  PlatformRole,
  Prisma,
  ReportReason,
  ReportTargetType,
} from "generated/prisma/client";
import { findReportIdsAbout, findReportsAbout, isOwnEvent } from "src/moderation/own-case";
import { AdminAuditLogService } from "src/moderation/platform/admin-audit-log.service";
import { ListAdminAuditQueryDto } from "src/moderation/platform/dto/list-admin-audit-query.dto";
import { addMember, cleanUp, createEvent, createUser, describeDbSuite, newClient, quietLogger } from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|auditlog|";

describeDbSuite("admin audit log list")("reading the audit log on Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const service = new AdminAuditLogService(prisma as never, logger as never);
  const eventIds: string[] = [];
  let eventId: string;
  /** Who reads the log, and who did what is in it. */
  let readerId: string;
  let actorId: string;

  const newModerator = async () => {
    const id = await createUser(prisma, SUB_PREFIX);
    await prisma.user.update({ where: { id }, data: { platformRole: PlatformRole.MODERATOR } });
    return id;
  };
  const newReport = async (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "As it was reported",
        targetType: ReportTargetType.MEMBER,
        reason: ReportReason.SPAM,
        ...data,
      },
    });
    return id;
  };
  const record = async (data: Partial<Prisma.AdminAuditEntryUncheckedCreateInput> = {}) => {
    const { id } = await prisma.adminAuditEntry.create({
      data: { actorId, action: AdminAuditAction.EVENT_RESTORED, eventId, ...data },
    });
    return id;
  };
  const list = (query: ListAdminAuditQueryDto = {}, callerId = readerId) =>
    service.list(callerId, { actorId, ...query });
  const idsOf = async (query?: ListAdminAuditQueryDto, callerId?: string) =>
    (await list(query, callerId)).items.map(({ id }) => id);

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    eventId = await createEvent(prisma);
    eventIds.push(eventId);
    readerId = await newModerator();
    actorId = await newModerator();
  });

  afterEach(() => cleanUp(prisma, eventIds.splice(0), SUB_PREFIX));
  afterAll(() => prisma.$disconnect());

  it("pages newest first, each entry once, also through entries of the same moment", async () => {
    const sameMoment = new Date("2026-12-10T12:00:00.000Z");
    const entries: { id: string; createdAt: Date }[] = [];
    for (const createdAt of [
      new Date("2026-12-09T00:00:00Z"),
      sameMoment,
      sameMoment,
      sameMoment,
      new Date("2026-12-11T00:00:00Z"),
    ]) {
      entries.push({ id: await record({ createdAt }), createdAt });
    }

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ limit: 2, cursor });
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items.map(({ id }) => id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);

    expect(seen).toEqual(
      entries
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
        .map(({ id }) => id),
    );
  });

  it("filters by staff member, actions and dates, bounds included", async () => {
    const [first, last] = ["2026-12-01T00:00:00.000Z", "2026-12-05T00:00:00.000Z"];
    const suspended = await record({ action: "EVENT_SUSPENDED", createdAt: new Date(first) });
    const restored = await record({ createdAt: new Date("2026-12-03T00:00:00.000Z") });
    const deleted = await record({ action: "EVENT_DELETED", createdAt: new Date(last) });
    const other = await newModerator();
    const byOther = await record({ actorId: other, createdAt: new Date(last) });

    expect(await idsOf()).toEqual([deleted, restored, suspended]);
    expect(await idsOf({ actorId: other })).toEqual([byOther]);
    expect(await idsOf({ action: ["EVENT_SUSPENDED", "EVENT_DELETED"] })).toEqual([deleted, suspended]);
    expect(await idsOf({ createdAfter: first, createdBefore: last })).toEqual([deleted, restored, suspended]);
    expect(await idsOf({ createdAfter: "2026-12-01T00:00:00.001Z", createdBefore: "2026-12-04T23:59:59Z" })).toEqual([
      restored,
    ]);
  });

  it("says who, what and where in today's words, and only ids once they are gone", async () => {
    const memberId = await createUser(prisma, SUB_PREFIX);
    const reportId = await newReport();
    await record({ action: "REPORT_MEMBER_REMOVED", reportId, targetUserId: memberId, details: { closedReports: 1 } });
    const nameOf = async (id: string) =>
      (await prisma.userDetails.findUnique({ where: { userId: id }, select: { name: true, username: true } })) ?? {
        name: null,
        username: null,
      };
    const { title } = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
    const [entry] = (await list()).items;
    expect(entry).toMatchObject({
      actor: { id: actorId, ...(await nameOf(actorId)) },
      account: { id: memberId, ...(await nameOf(memberId)) },
      event: { id: eventId, title },
      report: { id: reportId, reason: "SPAM", targetType: "MEMBER" },
      details: { closedReports: 1 },
    });

    // An account that is being deleted is out of sight before its row goes.
    await prisma.user.update({ where: { id: actorId }, data: { deletionStartedAt: new Date() } });
    await prisma.user.delete({ where: { id: memberId } });
    await prisma.event.delete({ where: { id: eventId } });
    expect((await list()).items[0]).toMatchObject({
      actor: { id: actorId, name: null, username: null },
      account: { id: memberId, name: null, username: null },
      event: { id: eventId, title: "As it was reported" },
    });

    await prisma.report.delete({ where: { id: reportId } });
    expect((await list()).items[0]).toMatchObject({
      event: { id: eventId, title: null },
      report: { id: reportId, reason: null, targetType: null },
    });
  });

  describe("a report about the reader", () => {
    const aboutReader: [string, () => Promise<string>][] = [
      ["that names them", () => newReport({ reportedUserId: readerId })],
      [
        "on their photo, or a cover they set",
        () => newReport({ targetType: "PHOTO", evidence: { create: { subjectUserId: readerId } } }),
      ],
      [
        "about an event they organize",
        async () => {
          await addMember(prisma, eventId, readerId, AccessLevel.ORGANIZER);
          return newReport({ targetType: "EVENT" });
        },
      ],
      [
        "about an event they organized then, and left",
        async () => {
          await addMember(prisma, eventId, readerId, AccessLevel.ORGANIZER);
          const id = await newReport({ targetType: "EVENT" });
          await prisma.eventAccess.deleteMany({ where: { userId: readerId } });
          return id;
        },
      ],
      [
        "about an event they organized, and that was deleted",
        async () => {
          await addMember(prisma, eventId, readerId, AccessLevel.ORGANIZER);
          const id = await newReport({ targetType: "EVENT" });
          await prisma.event.delete({ where: { id: eventId } });
          return id;
        },
      ],
    ];

    it.each(aboutReader)("%s: leaves out what others did to it, without a trace", async (_which, arrange) => {
      const reportId = await arrange();
      const [earlier, later] = [new Date("2026-12-09T00:00:00Z"), new Date("2026-12-10T00:00:00Z")];
      const hidden = await record({ action: "REPORT_AUTHORITY_REPORTED", reportId, createdAt: earlier });
      const shown = await record({ eventId: randomUUID(), createdAt: later });

      expect(await list({ action: ["REPORT_AUTHORITY_REPORTED"], limit: 1 })).toEqual({ items: [], nextCursor: null });
      expect(await list({ limit: 1 })).toMatchObject({ items: [{ id: shown }], nextCursor: null });

      // Anyone else reads it.
      const someoneElse = await newModerator();
      expect(await idsOf({}, someoneElse)).toEqual([shown, hidden]);
    });

    it.each(aboutReader)("%s: is the one the queue keeps apart as well", async (_which, arrange) => {
      const reportId = await arrange();
      const others = [await newReport({ eventId: null }), await newReport({ eventId: null, reporterId: readerId })];

      const every = await prisma.report.findMany({
        where: { id: { in: [reportId, ...others] } },
        include: { evidence: true },
      });
      const keptApart = [...(await findReportsAbout(prisma, readerId, every)).keys()];

      expect(keptApart).toEqual([reportId]);
      expect(await findReportIdsAbout(prisma, readerId)).toEqual(keptApart);
    });

    it("still shows them what they did to it themselves", async () => {
      const reportId = await newReport({ reportedUserId: readerId });
      const own = await record({ actorId: readerId, action: "REPORT_VIEWED", reportId, ownCase: true });

      expect(await idsOf({ actorId: readerId })).toEqual([own]);
    });
  });

  describe("an event or an account that is the reader's own case", () => {
    const aboutEvent = (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) =>
      newReport({ targetType: "EVENT", ...data });
    const organize = () => addMember(prisma, eventId, readerId, AccessLevel.ORGANIZER);
    const onEvent = () => record({ action: "EVENT_SUSPENDED" });
    const closed = { closedByRole: "PLATFORM", resolvedAt: new Date() } as const;
    const dismissed = { ...closed, status: "DISMISSED", closedReason: "DISMISSED" } as const;
    const upheld = { ...closed, status: "ACTIONED", closedReason: "MEMBER_REMOVED" } as const;
    let memberId: string;
    const onAccount = (targetUserId = memberId) => record({ action: "ACCOUNT_SUSPENDED", eventId: null, targetUserId });

    beforeEach(async () => {
      memberId = await createUser(prisma, SUB_PREFIX);
    });

    /** What others did to it is left out, and nothing shows that there was something. */
    const expectLeftOut = async (hidden: string) => {
      const { action } = await prisma.adminAuditEntry.findUniqueOrThrow({ where: { id: hidden } });
      const shown = await record({ eventId: randomUUID(), createdAt: new Date(Date.now() + 1000) });

      expect(await list({ limit: 1 })).toMatchObject({ items: [{ id: shown }], nextCursor: null });
      expect(await list({ action: [action], limit: 1 })).toEqual({ items: [], nextCursor: null });
      // Anyone else reads it.
      expect(await idsOf({}, await newModerator())).toEqual([shown, hidden]);
    };

    const ownEvents: [string, () => Promise<unknown>][] = [
      ["they organize", organize],
      ["they have an open report about", () => aboutEvent({ reporterId: readerId })],
      ["with an open report about them in it", () => newReport({ reportedUserId: readerId })],
      ["with an upheld report about them in it", () => newReport({ reportedUserId: readerId, ...upheld })],
      [
        "they organized while it was reported",
        async () => {
          await organize();
          await aboutEvent();
          await prisma.eventAccess.deleteMany({ where: { userId: readerId } });
        },
      ],
    ];
    it.each(ownEvents)("leaves out what others did to an event %s", async (_which, arrange) => {
      await arrange();

      expect(await isOwnEvent(prisma, readerId, eventId)).toBe(true);
      await expectLeftOut(await onEvent());
    });

    it("doesn't make another event theirs that they organize one", async () => {
      await organize();
      const another = await createEvent(prisma);
      eventIds.push(another);

      expect(await isOwnEvent(prisma, readerId, eventId)).toBe(true);
      expect(await isOwnEvent(prisma, readerId, another)).toBe(false);
    });

    it("leaves out a verdict on someone else's report about such an event", async () => {
      await newReport({ reportedUserId: readerId, ...upheld });

      await expectLeftOut(await record({ action: "REPORT_DISMISSED", reportId: await aboutEvent() }));
    });

    it("leaves out what others did to an account they have an open report about", async () => {
      await newReport({ reporterId: readerId, reportedUserId: memberId });

      await expectLeftOut(await onAccount());
    });

    it("leaves out what others did to their own account", async () => {
      await expectLeftOut(await onAccount(readerId));
    });

    it("leaves out what others did to a report they filed while it is open, and shows it once closed", async () => {
      const onMember = { action: "REPORT_VIEWED", createdAt: new Date("2026-12-09T00:00:00Z") } as const;
      const reportId = await newReport({ reporterId: readerId, reportedUserId: memberId });
      const hidden = await record({ ...onMember, reportId });
      await expectLeftOut(hidden);
      const onAnothers = await record({ ...onMember, reportId: await newReport({ reportedUserId: memberId }) });
      expect(await idsOf({ action: ["REPORT_VIEWED"] })).toEqual([onAnothers]);

      await prisma.report.update({ where: { id: reportId }, data: dismissed });

      expect((await idsOf({ action: ["REPORT_VIEWED"] })).sort()).toEqual([hidden, onAnothers].sort());
    });

    const othersCases: [string, () => Promise<string>][] = [
      ["an event they are no part of", onEvent],
      [
        "an event they are only a member of",
        async () => {
          await addMember(prisma, eventId, readerId, AccessLevel.PARTICIPANT);
          return onEvent();
        },
      ],
      [
        "an event where the report about them was dismissed",
        async () => {
          await newReport({ reportedUserId: readerId, ...dismissed });
          return onEvent();
        },
      ],
      [
        "an event once their report about it is closed",
        async () => {
          await aboutEvent({ reporterId: readerId, ...dismissed });
          return onEvent();
        },
      ],
      [
        "a report about somebody in an event they organize",
        async () => {
          await organize();
          return record({ action: "REPORT_VIEWED", reportId: await newReport({ reportedUserId: memberId }) });
        },
      ],
      ["an account they didn't report", () => onAccount()],
      [
        "an account once their report about it is closed",
        async () => {
          await newReport({ reporterId: readerId, reportedUserId: memberId, ...upheld });
          return onAccount();
        },
      ],
    ];
    it.each(othersCases)("shows what others did to %s", async (_which, arrange) => {
      expect(await idsOf()).toEqual([]);
      const shown = await arrange();

      expect(await idsOf()).toEqual([shown]);
    });

    it("still shows them what they did themselves", async () => {
      const onOwnEvent = await record({ actorId: readerId, createdAt: new Date("2026-12-09T00:00:00Z") });
      const onOwnAccount = await record({ actorId: readerId, eventId: null, targetUserId: memberId });
      await organize();
      await newReport({ reporterId: readerId, reportedUserId: memberId });

      expect(await idsOf({ actorId: readerId })).toEqual([onOwnAccount, onOwnEvent]);
    });

    it("fills every page around what it leaves out, up to the last", async () => {
      const others: string[] = [];
      for (let day = 1; day <= 4; day++) {
        await record({ createdAt: new Date(Date.UTC(2026, 11, day, 1)) });
        others.unshift(await record({ eventId: randomUUID(), createdAt: new Date(Date.UTC(2026, 11, day)) }));
      }
      await organize();

      const first = await list({ limit: 2 });
      const second = await list({ limit: 2, cursor: first.nextCursor! });

      expect([first, second].map(({ items }) => items.map(({ id }) => id))).toEqual([
        others.slice(0, 2),
        others.slice(2),
      ]);
      expect(second.nextCursor).toBeNull();
    });
  });

  it("logs who read it, never what it said", async () => {
    await record();

    await list({ action: ["EVENT_RESTORED"] });

    expect(logger.info).toHaveBeenCalledWith(
      {
        event: "admin.audit_log.listed",
        moderatorId: readerId,
        actorId,
        actions: ["EVENT_RESTORED"],
        entries: 1,
        audit: true,
      },
      expect.any(String),
    );
  });
});
