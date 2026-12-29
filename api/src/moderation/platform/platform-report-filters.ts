import { isUUID } from "class-validator";
import { Prisma, ReportQueue, ReportStatus } from "generated/prisma/client";
import { ListPlatformReportsQueryDto } from "./dto/list-platform-reports-query.dto";
import { escapeLike } from "./lookup-search";

export const statusesOf = (query: ListPlatformReportsQueryDto): ReportStatus[] => query.status ?? [ReportStatus.OPEN];

/** The filters whose answer a moderator may have about a report on themselves: its event, and its state. */
const placeFilters = (query: ListPlatformReportsQueryDto): Prisma.ReportWhereInput => ({
  status: { in: statusesOf(query) },
  eventId: query.eventId,
});

/** The reports about an account: those that name it, and those on a photo or cover of theirs. */
export const reportsAboutUser = (userId: string): Prisma.ReportWhereInput => ({
  OR: [{ reportedUserId: userId }, { evidence: { subjectUserId: userId } }],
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
  ...(subjectUserId ? [reportsAboutUser(subjectUserId)] : []),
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
  AND: [
    { id: { notIn: aboutCaller } },
    { queue: { in: query.queue ?? [ReportQueue.PLATFORM] } },
    placeFilters(query),
    ...contentFilters(query),
  ],
});

/**
 * Those about whoever asks, for the list's `aboutCaller`. Null for a query
 * that asks what reports say: finding theirs under a reason or a reporter
 * would tell them the reason or the reporter. The queue is not asked either,
 * so theirs are all listed from the start: a report on a member that goes
 * straight to the platform is about child safety or an intimate image. The
 * status is the caller's to compare, as a replaced report has another's
 * (withReplacementOutcome).
 */
export const matchingAboutCaller = (
  query: ListPlatformReportsQueryDto,
  aboutCaller: string[],
): Prisma.ReportWhereInput | null =>
  contentFilters(query).length > 0 ? null : { id: { in: aboutCaller }, eventId: query.eventId };
