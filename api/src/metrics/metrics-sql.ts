import { Prisma } from "generated/prisma/client";
import { REPORTING_TIME_ZONE } from "src/common/utils/reporting-day";

/** A moment as the timestamp columns hold it: UTC without a zone, whatever the session's zone is. */
const moment = (at: Date): Prisma.Sql => Prisma.sql`${at.toISOString()}::timestamp(3)`;

/** Whether `column`, written here and never taken from a request, is from `from` up to but not at `until`. */
export const madeDuring = (column: string, from: Date, until: Date): Prisma.Sql =>
  Prisma.sql`${Prisma.raw(column)} >= ${moment(from)} AND ${Prisma.raw(column)} < ${moment(until)}`;

/** The reporting day `column` falls on. */
export const reportingDayOf = (column: string): Prisma.Sql =>
  Prisma.sql`(${Prisma.raw(column)} AT TIME ZONE 'UTC' AT TIME ZONE ${REPORTING_TIME_ZONE}::text)::date`;
