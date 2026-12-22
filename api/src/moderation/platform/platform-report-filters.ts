import { isUUID } from "class-validator";
import { Prisma, ReportQueue, ReportStatus } from "generated/prisma/client";
import { ListPlatformReportsQueryDto } from "./dto/list-platform-reports-query.dto";

/** `contains` hands the text to LIKE as it is, where these three are not themselves. */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, "\\$&");

export const statusesOf = (query: ListPlatformReportsQueryDto): ReportStatus[] => query.status ?? [ReportStatus.OPEN];

/** The filters whose answer a moderator may have about a report on themselves: where it waits, and its state. */
const placeFilters = (query: ListPlatformReportsQueryDto): Prisma.ReportWhereInput => ({
  queue: { in: query.queue ?? [ReportQueue.PLATFORM] },
  status: { in: statusesOf(query) },
  eventId: query.eventId,
});

/** Those that ask what a report says. */
const contentFilters = ({
  reason,
  reporterId,
  subjectUserId,
  search,
}: ListPlatformReportsQueryDto): Prisma.ReportWhereInput[] => [
  ...(reason ? [{ reason: { in: reason } }] : []),
  ...(reporterId ? [{ reporterId }] : []),
  ...(subjectUserId ? [{ OR: [{ reportedUserId: subjectUserId }, { evidence: { subjectUserId } }] }] : []),
  ...(search
    ? [
        {
          OR: [
            { eventTitle: { contains: escapeLike(search), mode: "insensitive" as const } },
            ...(isUUID(search, "loose") ? [{ id: search }] : []),
          ],
        },
      ]
    : []),
];

/** The reports a query asks for, leaving out those about whoever asks. */
export const matchingReports = (
  query: ListPlatformReportsQueryDto,
  aboutCaller: string[],
): Prisma.ReportWhereInput => ({
  AND: [{ id: { notIn: aboutCaller } }, placeFilters(query), ...contentFilters(query)],
});

/**
 * Those about whoever asks, for the list's `aboutCaller`. Null for a query
 * that asks what reports say: finding theirs under a reason or a reporter
 * would tell them the reason or the reporter.
 */
export const matchingAboutCaller = (
  query: ListPlatformReportsQueryDto,
  aboutCaller: string[],
): Prisma.ReportWhereInput | null =>
  contentFilters(query).length > 0 ? null : { AND: [{ id: { in: aboutCaller } }, placeFilters(query)] };
