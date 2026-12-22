import { Injectable } from "@nestjs/common";
import { AccessLevel, Event, Prisma, ReportStatus } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import {
  KEYSET_ORDER_BY,
  KEYSET_ORDER_BY_OLDEST,
  keysetAfter,
  toKeysetPage,
} from "src/common/pagination/keyset-cursor";
import { DEFAULT_PAGE_SIZE } from "src/common/pagination/pagination.constants";
import { EventStatus, eventStatusOf } from "src/events/events.constants";
import { EventLimits, EventPlanService, EventUsage, eventsInGalleryState } from "src/plans/event-plan.service";
import { galleryStateOf } from "src/plans/plans.constants";
import { PrismaService } from "src/prisma/prisma.service";
import { EventListResponseDto, EventPersonDto, EventSummaryDto } from "./dto/event-lookup-response.dto";
import { SearchEventsQueryDto } from "./dto/search-events-query.dto";
import { escapeLike, LookupSearch, parseLookupSearch } from "./lookup-search";

const personSelect = {
  id: true,
  details: { select: { name: true, username: true } },
} satisfies Prisma.UserSelect;

/** eventStatusOf, as a filter. */
const WITH_STATUS: Record<EventStatus, Prisma.EventWhereInput> = {
  ACTIVE: { suspendedAt: null, underReviewAt: null },
  UNDER_REVIEW: { suspendedAt: null, underReviewAt: { not: null } },
  SUSPENDED: { suspendedAt: { not: null } },
};

const matching = (search: LookupSearch): Prisma.EventWhereInput =>
  "id" in search ? search : { title: { contains: escapeLike(search.text), mode: "insensitive" } };

const toPerson = (user: Prisma.UserGetPayload<{ select: typeof personSelect }>): EventPersonDto => ({
  userId: user.id,
  name: user.details?.name ?? null,
  username: user.details?.username ?? null,
});

/** Named one by one: the row also has the invite link, the cover's key and the description. */
const toSummary = (event: Event, limits: EventLimits, usage: EventUsage): EventSummaryDto => ({
  id: event.id,
  title: event.title,
  createdAt: event.createdAt,
  status: eventStatusOf(event),
  underReviewAt: event.underReviewAt,
  suspendedAt: event.suspendedAt,
  galleryState: galleryStateOf(event),
  galleryOpensAt: event.galleryOpensAt,
  galleryClosesAt: event.galleryClosesAt,
  timezone: event.timezone,
  plan: limits.plan,
  limits: { members: limits.memberLimit, storageBytes: limits.storageLimitBytes?.toString() ?? null },
  usage: { members: usage.members, storageBytes: usage.storageBytes.toString() },
});

/**
 * Finds events for a platform moderator (docs/moderation.md §8). Read-only.
 * Logged like AccountLookupService: who looked and at which events, never what
 * was typed.
 */
@Injectable()
export class EventLookupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventPlanService: EventPlanService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /** Events by title or id, the newest first. */
  async search(moderatorId: string, query: SearchEventsQueryDto): Promise<EventListResponseDto> {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const search = query.q === undefined ? undefined : parseLookupSearch(query.q);
    const events = await this.prisma.event.findMany({
      where: {
        AND: [
          ...(search ? [matching(search)] : []),
          ...(query.status ? [WITH_STATUS[query.status]] : []),
          ...(query.galleryState ? [eventsInGalleryState(query.galleryState)] : []),
          ...keysetAfter(query.cursor),
        ],
      },
      orderBy: KEYSET_ORDER_BY,
      take: limit + 1,
    });

    const page = toKeysetPage(events, limit);
    const eventIds = page.items.map((event) => event.id);
    const [limits, usage, organizers, openReports] = await Promise.all([
      this.eventPlanService.limitsForEvents(page.items),
      this.eventPlanService.usageFor(eventIds),
      this.findHosts(eventIds),
      this.countOpenReports(eventIds),
    ]);
    this.logger.info(
      {
        event: "event.listed",
        moderatorId,
        eventIds,
        searchedBy: search && ("id" in search ? "id" : "title"),
        status: query.status,
        galleryState: query.galleryState,
        audit: true,
      },
      "A moderator looked up events",
    );
    return {
      items: page.items.map((event) => ({
        ...toSummary(event, limits.get(event.id)!, usage.get(event.id)!),
        organizer: organizers.get(event.id) ?? null,
        openReportCount: openReports.get(event.id) ?? 0,
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** Each event's longest-standing organizer. */
  private async findHosts(eventIds: string[]): Promise<Map<string, EventPersonDto>> {
    const organizers = await this.prisma.eventAccess.findMany({
      where: { eventId: { in: eventIds }, accessLevel: AccessLevel.ORGANIZER },
      select: { eventId: true, user: { select: personSelect } },
      orderBy: KEYSET_ORDER_BY_OLDEST,
      distinct: ["eventId"],
    });
    return new Map(organizers.map(({ eventId, user }) => [eventId, toPerson(user)]));
  }

  private async countOpenReports(eventIds: string[]): Promise<Map<string | null, number>> {
    const rows = await this.prisma.report.groupBy({
      by: ["eventId"],
      where: { eventId: { in: eventIds }, status: ReportStatus.OPEN },
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.eventId, row._count._all]));
  }
}
