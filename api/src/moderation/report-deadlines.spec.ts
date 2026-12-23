import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import {
  REMOVAL_DEADLINE_HOURS,
  ageInDays,
  alertRemovalDeadlines,
  dueAtOf,
  markReports,
  remindLongOpenReports,
  removalDueAtFor,
} from "./report-deadlines";
import { STALE_REPORT_AFTER_HOURS } from "./moderation.constants";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

describe("report deadlines", () => {
  const eventId = "66666666-6666-6666-6666-666666666666";
  const filedAt = new Date("2026-06-10T12:00:00.000Z");
  const dueAt = new Date(filedAt.getTime() + REMOVAL_DEADLINE_HOURS * HOUR_MS);
  const at = (hoursAfterFiling: number) => new Date(filedAt.getTime() + hoursAfterFiling * HOUR_MS);

  let prisma: DeepMockProxy<PrismaClient>;
  let logger: { warn: jest.Mock; info: jest.Mock };

  const ncii = {
    id: "r-ncii",
    eventId,
    reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
    queue: "PLATFORM",
    removalDueAt: dueAt,
  };

  // The database as the check sees it at `now`: one OPEN intimate-image
  // report filed at `filedAt`, with whichever alerts already went out.
  const reportAt = (now: Date, alerted: { soon?: boolean; overdue?: boolean } = {}) => {
    prisma.report.findMany.mockImplementation(((args: {
      where: {
        removalDueAt?: { gt?: Date; lte: Date };
        removalDueSoonAlertedAt?: null | object;
        removalOverdueAlertedAt?: null | object;
      };
    }) => {
      const { removalDueAt, removalDueSoonAlertedAt, removalOverdueAlertedAt } = args.where;
      // The marking looks the announced reports up by id.
      if (!removalDueAt) return Promise.resolve([ncii]);
      const inWindow = (!removalDueAt.gt || dueAt > removalDueAt.gt) && dueAt <= removalDueAt.lte;
      // A query may ask for a mark to be unset (null) or set (anything else), or not mention it.
      const matches = (condition: null | object | undefined, sent = false) =>
        condition === undefined || (condition === null) !== sent;
      const found =
        inWindow && matches(removalDueSoonAlertedAt, alerted.soon) && matches(removalOverdueAlertedAt, alerted.overdue);
      return Promise.resolve(found ? [ncii] : []);
    }) as never);
    return now;
  };

  const run = (now: Date) => alertRemovalDeadlines(prisma, logger as unknown as PinoLogger, now);

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    prisma.$transaction.mockImplementation(((fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)) as never);
    // FOR UPDATE SKIP LOCKED: no other request holds the reports.
    prisma.$queryRaw.mockImplementation(((_sql: unknown, ids: string[]) =>
      Promise.resolve(ids.map((id) => ({ id })))) as never);
    logger = { warn: jest.fn(), info: jest.fn() };
  });

  describe("removalDueAtFor", () => {
    it("gives an intimate-image report 48 hours from filing, and any other none", () => {
      expect(removalDueAtFor("NON_CONSENSUAL_INTIMATE_IMAGE", filedAt)).toEqual(dueAt);
      expect(removalDueAtFor("CHILD_SAFETY", filedAt)).toBeNull();
      expect(removalDueAtFor("SPAM", filedAt)).toBeNull();
    });
  });

  describe("dueAtOf", () => {
    const report = {
      status: "OPEN",
      queue: "PLATFORM",
      createdAt: filedAt,
      escalatedAt: at(10),
      removalDueAt: null,
    } as const;

    it("gives the platform its response window from when the report got there", () => {
      expect(dueAtOf(report)).toEqual(at(10 + STALE_REPORT_AFTER_HOURS));
    });

    it("gives organizers theirs from the filing: after it the report moves to the platform", () => {
      expect(dueAtOf({ ...report, queue: "ORGANIZERS", escalatedAt: null })).toEqual(at(STALE_REPORT_AFTER_HOURS));
    });

    it("keeps to the legal deadline of an intimate image", () => {
      expect(dueAtOf({ ...report, removalDueAt: dueAt })).toEqual(dueAt);
    });

    it("is over once the report is closed", () => {
      expect(dueAtOf({ ...report, status: "DISMISSED", removalDueAt: dueAt })).toBeNull();
    });
  });

  describe("alertRemovalDeadlines", () => {
    it("says nothing in the first 36 hours", async () => {
      await expect(run(reportAt(at(35)))).resolves.toEqual({ removalDueSoon: 0, removalOverdue: 0 });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("pages once at 36 hours, naming the report and no person, and marks it", async () => {
      const now = reportAt(at(36));

      await expect(run(now)).resolves.toEqual({ removalDueSoon: 1, removalOverdue: 0 });

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        {
          event: "report.removal_due_soon",
          reportId: "r-ncii",
          eventId,
          reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
          queue: "PLATFORM",
          removalDueAt: dueAt,
          severity: "page",
          hoursLeft: 12,
          // The database couldn't say: the page goes out all the same.
          nobodyFree: null,
        },
        expect.any(String),
      );
      expect(prisma.report.updateMany).toHaveBeenCalledWith({
        where: { AND: [{ id: { in: ["r-ncii"] } }, { id: { in: ["r-ncii"] }, removalDueSoonAlertedAt: null }] },
        data: { removalDueSoonAlertedAt: now },
      });
    });

    it("does not repeat the warning on the next hourly run", async () => {
      await expect(run(reportAt(at(37), { soon: true }))).resolves.toEqual({ removalDueSoon: 0, removalOverdue: 0 });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("pages once more at 48 hours, and never again", async () => {
      const now = reportAt(at(48), { soon: true });

      await expect(run(now)).resolves.toEqual({ removalDueSoon: 0, removalOverdue: 1 });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "report.removal_overdue",
          reportId: "r-ncii",
          severity: "page",
          hoursOverdue: 0,
        }),
        expect.any(String),
      );
      expect(prisma.report.updateMany).toHaveBeenCalledWith({
        where: { AND: [{ id: { in: ["r-ncii"] } }, { id: { in: ["r-ncii"] }, removalOverdueAlertedAt: null }] },
        data: { removalOverdueAlertedAt: now },
      });

      logger.warn.mockClear();
      await expect(run(reportAt(at(49), { soon: true, overdue: true }))).resolves.toEqual({
        removalDueSoon: 0,
        removalOverdue: 0,
      });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("announces an overdue removal on its own when the due-soon window was missed", async () => {
      // No hourly run fell between 36 and 48 hours after filing, so no warning went out.
      const now = reportAt(at(49));

      await expect(run(now)).resolves.toEqual({ removalDueSoon: 0, removalOverdue: 1 });

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "report.removal_overdue",
          reportId: "r-ncii",
          severity: "page",
          hoursOverdue: 1,
        }),
        expect.any(String),
      );
      expect(prisma.report.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.report.updateMany).toHaveBeenCalledWith({
        where: { AND: [{ id: { in: ["r-ncii"] } }, { id: { in: ["r-ncii"] }, removalOverdueAlertedAt: null }] },
        data: { removalOverdueAlertedAt: now },
      });
    });

    it("asks only about OPEN reports", async () => {
      await run(reportAt(at(36)));

      const announced = prisma.report.findMany.mock.calls.filter(([args]) => args?.where?.removalDueAt);
      expect(announced).toHaveLength(2);
      for (const [args] of announced) {
        expect(args).toMatchObject({ where: { status: "OPEN" } });
      }
    });
  });

  describe("remindLongOpenReports", () => {
    const now = new Date("2026-06-20T12:00:00.000Z");
    const cutoff = new Date(now.getTime() - 7 * DAY_MS);
    const due = { status: "OPEN", createdAt: { lt: cutoff }, overdueAlertedAt: { lt: cutoff } };
    const remind = () => remindLongOpenReports(prisma, logger as unknown as PinoLogger, now);

    it("announces OPEN reports over a week old, last announced a week ago or more, in one line", async () => {
      prisma.report.count.mockResolvedValue(3);
      prisma.report.findMany.mockResolvedValue([
        { id: "r-1", eventId, createdAt: new Date("2026-06-01T12:00:00.000Z") },
        { id: "r-2", eventId: null, createdAt: new Date("2026-06-05T12:00:00.000Z") },
      ] as never);

      await expect(remind()).resolves.toBe(3);

      expect(prisma.report.count).toHaveBeenCalledWith({ where: due });
      expect(logger.warn).toHaveBeenCalledWith(
        {
          event: "report.stale",
          reminder: true,
          stale: 3,
          remindAfterDays: 7,
          ageDays: 19,
          reportIds: ["r-1", "r-2"],
          eventIds: [eventId],
          severity: "ticket",
        },
        expect.any(String),
      );
      // Marked now, so each comes round again a week later, not every hour.
      expect(prisma.report.updateMany).toHaveBeenCalledWith({
        where: { AND: [{ id: { in: ["r-1", "r-2"] } }, due] },
        data: { overdueAlertedAt: now },
      });
    });

    it("says nothing when no report is due a reminder", async () => {
      prisma.report.count.mockResolvedValue(0);
      prisma.report.findMany.mockResolvedValue([]);

      await expect(remind()).resolves.toBe(0);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(prisma.report.updateMany).not.toHaveBeenCalled();
    });
  });

  it("leaves out a report another request is settling, for the next run", async () => {
    prisma.report.findMany.mockResolvedValue([{ id: "r-free" }, { id: "r-held" }] as never);
    prisma.$queryRaw.mockResolvedValue([{ id: "r-free" }]);

    await markReports(prisma, { status: "OPEN" }, { overdueAlertedAt: filedAt });

    expect(prisma.report.updateMany).toHaveBeenCalledWith({
      where: { AND: [{ id: { in: ["r-free"] } }, { status: "OPEN" }] },
      data: { overdueAlertedAt: filedAt },
    });
  });

  it("counts age in whole days", () => {
    expect(ageInDays(filedAt, new Date(filedAt.getTime() + 7 * DAY_MS - 1))).toBe(6);
    expect(ageInDays(filedAt, new Date(filedAt.getTime() + 7 * DAY_MS))).toBe(7);
  });
});
