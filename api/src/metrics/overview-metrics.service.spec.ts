import type { DailyTotals } from "generated/prisma/client";
import type { PrismaService } from "src/prisma/prisma.service";
import { OverviewMetricsService } from "./overview-metrics.service";

/** 6 December 2026, 15:00 in Toronto: the ranges below end on the 5th. */
const NOW = new Date("2026-12-06T20:00:00.000Z");

const MEASURED = {
  accounts: 100,
  suspendedAccounts: 1,
  upcomingEvents: 2,
  openEvents: 3,
  closedEvents: 4,
  suspendedEvents: 5,
  photos: 6,
  photoBytes: 5_000_000_000n,
  openReports: 7,
};
const NOT_MEASURED = Object.fromEntries(Object.keys(MEASURED).map((column) => [column, null]));

const row = (day: string, data: Partial<DailyTotals> = {}): DailyTotals =>
  ({
    day: new Date(`${day}T00:00:00.000Z`),
    newAccounts: 1,
    newEvents: 0,
    joins: 0,
    photosAdded: 0,
    ...MEASURED,
    ...data,
  }) as DailyTotals;

describe("OverviewMetricsService", () => {
  const dailyTotals = { findFirst: jest.fn(), findMany: jest.fn() };
  const service = new OverviewMetricsService({ dailyTotals } as unknown as PrismaService);

  /** Stands in for the table: the first row ever, and those of the days asked for. */
  const given = (rows: DailyTotals[]) => {
    dailyTotals.findFirst.mockResolvedValue(rows[0] ?? null);
    dailyTotals.findMany.mockImplementation(({ where }: { where: { day: { gte: Date; lte: Date } } }) =>
      Promise.resolve(rows.filter(({ day }) => day >= where.day.gte && day <= where.day.lte)),
    );
  };
  const overview = (from: string, to = "2026-12-05") => service.overview({ from, to }, NOW);

  it("tells apart a day before counting began, one nobody counted, one counted late and one with nothing", async () => {
    given([
      row("2026-12-02", { newAccounts: 0 }),
      row("2026-12-04", { newAccounts: 3, ...NOT_MEASURED }),
      row("2026-12-05"),
    ]);

    const { range, days } = await overview("2026-12-01");

    expect(days.map(({ day, status, newAccounts }) => [day, status, newAccounts])).toEqual([
      ["2026-12-01", "BEFORE_COLLECTION", null],
      ["2026-12-02", "COUNTED", 0],
      ["2026-12-03", "MISSING", null],
      ["2026-12-04", "COUNTED_LATE", 3],
      ["2026-12-05", "COUNTED", 1],
    ]);
    expect(range).toMatchObject({ days: 5, daysCounted: 3, collectedFrom: "2026-12-02", timeZone: "America/Toronto" });
  });

  it("knows nothing before the first night", async () => {
    given([]);

    const { range, standing, totals, days } = await overview("2026-12-04");

    expect(range).toMatchObject({ collectedFrom: null, daysCounted: 0 });
    expect(standing).toBeNull();
    expect(totals.newAccounts).toEqual({ value: null, previous: null });
    expect(days.map(({ status }) => status)).toEqual(["BEFORE_COLLECTION", "BEFORE_COLLECTION"]);
  });

  describe("compares with the days before", () => {
    const FOUR_DAYS = ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];

    it("when every day of both periods was counted", async () => {
      given(FOUR_DAYS.map((day, index) => row(day, { newAccounts: index + 1 })));

      expect((await overview("2026-12-04")).totals.newAccounts).toEqual({ value: 7, previous: 3 });
    });

    it.each(FOUR_DAYS)("not when %s is missing", async (missing) => {
      given([row("2026-11-01"), ...FOUR_DAYS.filter((day) => day !== missing).map((day) => row(day))]);

      const { newAccounts } = (await overview("2026-12-04")).totals;

      expect(newAccounts.previous).toBeNull();
      expect(newAccounts.value).toBeGreaterThan(0);
    });
  });

  describe("says how things stood", () => {
    it("on the latest measured day, not one filled in later, and before the range", async () => {
      given([
        row("2026-12-03", { accounts: 90 }),
        row("2026-12-04", { accounts: 95 }),
        row("2026-12-05", NOT_MEASURED as Partial<DailyTotals>),
      ]);

      const { standing, standingBefore } = await overview("2026-12-04");

      expect(standing).toEqual({ ...MEASURED, day: "2026-12-04", accounts: 95, photoBytes: "5000000000" });
      expect(standingBefore).toMatchObject({ day: "2026-12-03", accounts: 90 });
    });

    it("as unknown before the range when that very day wasn't measured", async () => {
      given([row("2026-12-02"), row("2026-12-03", NOT_MEASURED as Partial<DailyTotals>), row("2026-12-05")]);
      expect((await overview("2026-12-04")).standingBefore).toBeNull();

      given([row("2026-12-02"), row("2026-12-05")]);
      expect((await overview("2026-12-04")).standingBefore).toBeNull();
    });
  });
});
