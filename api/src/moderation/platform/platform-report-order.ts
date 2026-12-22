import { BadRequestException } from "@nestjs/common";
import { isUUID } from "class-validator";
import { Prisma, Report, ReportStatus } from "generated/prisma/client";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { decodeKeysetCursor } from "src/common/pagination/keyset-cursor";
import { PLATFORM_ONLY_REPORT_REASONS } from "../moderation.constants";
import { dueAtOf } from "../report-deadlines";

export enum PlatformReportSort {
  OLDEST = "OLDEST",
  TIME_LEFT = "TIME_LEFT",
  RECENTLY_CLOSED = "RECENTLY_CLOSED",
}

/** The orders that need a cursor of their own; OLDEST pages with the shared keyset. */
type OwnCursorSort = Exclude<PlatformReportSort, PlatformReportSort.OLDEST>;

/** Where a report stands in one of these orders, and what a cursor carries. */
interface Position {
  /** TIME_LEFT: 0 for the reasons only the platform handles, 1 for the rest. */
  rank: number;
  at: Date;
  id: string;
}

const SEPARATOR = "|";

/** Names its order, so a cursor of one never lands on a wrong page of another. */
const encodeCursor = (sort: OwnCursorSort, { rank, at, id }: Position): string =>
  Buffer.from([sort, rank, at.toISOString(), id].join(SEPARATOR)).toString("base64url");

const decodeCursor = (sort: OwnCursorSort, cursor: string): Position => {
  const [name, rank, timestamp = "", id, ...rest] = Buffer.from(cursor, "base64url").toString("utf8").split(SEPARATOR);
  const at = new Date(timestamp);
  // Strict, like decodeKeysetCursor: only what encodeCursor writes.
  const valid =
    rest.length === 0 &&
    name === String(sort) &&
    /^[01]$/.test(rank ?? "") &&
    /^\d{4}-/.test(timestamp) &&
    !Number.isNaN(at.getTime()) &&
    at.toISOString() === timestamp &&
    isUUID(id, "loose");
  if (!valid) throw new BadRequestException(RESPONSE_TEMPLATES.INVALID_FORMAT("cursor", cursor));
  return { rank: Number(rank), at, id };
};

/**
 * Refuses, before any query runs, an order that doesn't suit the statuses, and
 * a cursor from another order. Only an OPEN report has time left, and only a
 * closed one was closed.
 */
export const assertSortFits = (sort: PlatformReportSort, statuses: ReportStatus[], cursor?: string): void => {
  const open = statuses.filter((status) => status === ReportStatus.OPEN).length;
  if (sort === PlatformReportSort.TIME_LEFT && open < statuses.length) {
    throw new BadRequestException(RESPONSE_TEMPLATES.INVALID_VALUE("sort", sort, "used with status OPEN alone"));
  }
  if (sort === PlatformReportSort.RECENTLY_CLOSED && open > 0) {
    throw new BadRequestException(RESPONSE_TEMPLATES.INVALID_VALUE("sort", sort, "used with closed statuses alone"));
  }
  if (!cursor) return;
  if (sort === PlatformReportSort.OLDEST) decodeKeysetCursor(cursor);
  else decodeCursor(sort, cursor);
};

/** What TIME_LEFT needs of each OPEN report. */
export const TIME_LEFT_SELECT = {
  id: true,
  reason: true,
  status: true,
  queue: true,
  createdAt: true,
  escalatedAt: true,
  removalDueAt: true,
} satisfies Prisma.ReportSelect;

type TimedReport = Pick<Report, keyof typeof TIME_LEFT_SELECT>;

const timeLeftPosition = (report: TimedReport): Position => ({
  rank: PLATFORM_ONLY_REPORT_REASONS.includes(report.reason) ? 0 : 1,
  at: dueAtOf(report) ?? report.createdAt,
  id: report.id,
});

const compare = (a: Position, b: Position): number =>
  a.rank - b.rank || a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * One page of the most urgent reports: child safety and intimate images first,
 * then whatever is due soonest. Sorted here and not by the database, so that
 * dueAtOf stays the one place that knows a deadline.
 *
 * @returns The page's ids in order.
 */
export const pageByTimeLeft = (
  reports: TimedReport[],
  cursor: string | undefined,
  limit: number,
): { ids: string[]; nextCursor: string | null } => {
  const after = cursor ? decodeCursor(PlatformReportSort.TIME_LEFT, cursor) : null;
  const positions = reports
    .map(timeLeftPosition)
    .filter((position) => !after || compare(position, after) > 0)
    .sort(compare);
  const page = positions.slice(0, limit);
  return {
    ids: page.map(({ id }) => id),
    nextCursor: positions.length > limit ? encodeCursor(PlatformReportSort.TIME_LEFT, page[page.length - 1]) : null,
  };
};

export const RECENTLY_CLOSED_ORDER_BY: Prisma.ReportOrderByWithRelationInput[] = [
  { resolvedAt: "desc" },
  { id: "desc" },
];

/** The rows after `cursor` in RECENTLY_CLOSED_ORDER_BY. Every closed report has a `resolvedAt`. */
export const recentlyClosedAfter = (cursor: string | undefined): Prisma.ReportWhereInput[] => {
  if (!cursor) return [];
  const { at, id } = decodeCursor(PlatformReportSort.RECENTLY_CLOSED, cursor);
  return [{ OR: [{ resolvedAt: { lt: at } }, { resolvedAt: at, id: { lt: id } }] }];
};

export const recentlyClosedCursor = (report: Pick<Report, "id" | "resolvedAt" | "createdAt">): string =>
  encodeCursor(PlatformReportSort.RECENTLY_CLOSED, {
    rank: 0,
    at: report.resolvedAt ?? report.createdAt,
    id: report.id,
  });
