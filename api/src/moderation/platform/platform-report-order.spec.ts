import { ReportStatus } from "generated/prisma/client";
import { encodeKeysetCursor } from "src/common/pagination/keyset-cursor";
import {
  PlatformReportSort,
  assertSortFits,
  pageByTimeLeft,
  recentlyClosedAfter,
  recentlyClosedCursor,
} from "./platform-report-order";

const HOUR_MS = 60 * 60 * 1000;
const now = new Date("2026-12-18T12:00:00.000Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * HOUR_MS);
const idOf = (digit: number) => `${digit}0000000-0000-4000-8000-000000000000`;

type Timed = Parameters<typeof pageByTimeLeft>[0][number];
const report = (digit: number, overrides: Partial<Timed> = {}): Timed => ({
  id: idOf(digit),
  reason: "SPAM",
  status: "OPEN",
  queue: "PLATFORM",
  createdAt: hoursAgo(100),
  escalatedAt: hoursAgo(1),
  removalDueAt: null,
  ...overrides,
});

describe("pageByTimeLeft", () => {
  const intimate = report(9, {
    reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
    escalatedAt: hoursAgo(30),
    removalDueAt: new Date(hoursAgo(30).getTime() + 48 * HOUR_MS),
  });
  const childSafety = report(8, { reason: "CHILD_SAFETY", escalatedAt: hoursAgo(3) });
  const overdue = report(7, { escalatedAt: hoursAgo(40) });
  const soon = report(6, { escalatedAt: hoursAgo(20) });
  const [tieA, tieB] = [report(1), report(2)];
  const everything = [tieB, soon, childSafety, tieA, overdue, intimate];
  const inOrder = [intimate, childSafety, overdue, soon, tieA, tieB].map(({ id }) => id);

  it("puts child safety and intimate images first, then whatever is due soonest, then the id", () => {
    expect(pageByTimeLeft(everything, undefined, 10)).toEqual({ ids: inOrder, nextCursor: null });
  });

  it.each([1, 2, 3, 6])("gives every report once in pages of %i", (limit) => {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = pageByTimeLeft(everything, cursor, limit);
      seen.push(...page.ids);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);

    expect(seen).toEqual(inOrder);
  });

  it("goes on from the same place when the last report of a page has closed since", () => {
    const { nextCursor } = pageByTimeLeft(everything, undefined, 3);

    const left = everything.filter((one) => one !== overdue);
    expect(pageByTimeLeft(left, nextCursor!, 10).ids).toEqual(inOrder.slice(3));
  });
});

describe("cursors", () => {
  const closed = { id: idOf(1), resolvedAt: now, createdAt: hoursAgo(5) };
  const raw = (text: string) => Buffer.from(text).toString("base64url");

  it("continues after the last closed report", () => {
    expect(recentlyClosedAfter(recentlyClosedCursor(closed))).toEqual([
      { OR: [{ resolvedAt: { lt: now } }, { resolvedAt: now, id: { lt: closed.id } }] },
    ]);
    expect(recentlyClosedAfter(undefined)).toEqual([]);
  });

  it.each([
    ["nothing of ours", "nope"],
    ["the oldest-first order's", encodeKeysetCursor({ createdAt: now, id: idOf(1) })],
    ["the year 0", raw(`RECENTLY_CLOSED|0|0000-01-01T00:00:00.000Z|${idOf(1)}`)],
    ["one by time left", raw(`TIME_LEFT|0|${now.toISOString()}|${idOf(1)}`)],
    ["one with a rank there isn't", raw(`RECENTLY_CLOSED|2|${now.toISOString()}|${idOf(1)}`)],
    ["one with a date written otherwise", raw(`RECENTLY_CLOSED|0|2026-12-18|${idOf(1)}`)],
    ["one without an id", raw(`RECENTLY_CLOSED|0|${now.toISOString()}|1`)],
  ])("refuses %s", (_what, cursor) => {
    expect(() => recentlyClosedAfter(cursor)).toThrow("not a valid format");
  });

  it("refuses a closed list's cursor for the order by time left", () => {
    expect(() => pageByTimeLeft([], recentlyClosedCursor(closed), 10)).toThrow("not a valid format");
  });
});

describe("assertSortFits", () => {
  const closedStatuses = Object.values(ReportStatus).filter((status) => status !== "OPEN");

  it.each<[PlatformReportSort, ReportStatus[]]>([
    [PlatformReportSort.OLDEST, Object.values(ReportStatus)],
    [PlatformReportSort.TIME_LEFT, ["OPEN"]],
    [PlatformReportSort.RECENTLY_CLOSED, closedStatuses],
  ])("allows %s with %j", (sort, statuses) => {
    expect(() => assertSortFits(sort, statuses)).not.toThrow();
  });

  it.each<[PlatformReportSort, ReportStatus[]]>([
    [PlatformReportSort.TIME_LEFT, ["OPEN", "DISMISSED"]],
    [PlatformReportSort.TIME_LEFT, ["DISMISSED"]],
    [PlatformReportSort.RECENTLY_CLOSED, ["OPEN"]],
    [PlatformReportSort.RECENTLY_CLOSED, ["ACTIONED", "OPEN"]],
  ])("refuses %s with %j", (sort, statuses) => {
    expect(() => assertSortFits(sort, statuses)).toThrow('sort "');
  });

  it("refuses another order's cursor, in every order", () => {
    const oldest = encodeKeysetCursor({ createdAt: now, id: idOf(1) });
    const closed = recentlyClosedCursor({ id: idOf(1), resolvedAt: now, createdAt: now });

    expect(() => assertSortFits(PlatformReportSort.OLDEST, ["OPEN"], oldest)).not.toThrow();
    expect(() => assertSortFits(PlatformReportSort.RECENTLY_CLOSED, ["ACTIONED"], closed)).not.toThrow();
    expect(() => assertSortFits(PlatformReportSort.OLDEST, ["OPEN"], closed)).toThrow("not a valid format");
    expect(() => assertSortFits(PlatformReportSort.TIME_LEFT, ["OPEN"], oldest)).toThrow("not a valid format");
    expect(() => assertSortFits(PlatformReportSort.TIME_LEFT, ["OPEN"], closed)).toThrow("not a valid format");
  });
});
