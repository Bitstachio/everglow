import { Injectable, NotFoundException } from "@nestjs/common";
import { AccessLevel, Event, Prisma, ReportQueue, ReportStatus } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { CursorPageQueryDto } from "src/common/pagination/cursor-page-query.dto";
import {
  KEYSET_ORDER_BY,
  KEYSET_ORDER_BY_OLDEST,
  keysetAfter,
  keysetAfterOldest,
  toKeysetPage,
} from "src/common/pagination/keyset-cursor";
import { DEFAULT_PAGE_SIZE } from "src/common/pagination/pagination.constants";
import { EventStatus, eventStatusOf } from "src/events/events.constants";
import { EventLimits, EventPlanService, EventUsage, eventsInGalleryState } from "src/plans/event-plan.service";
import { calendarDateOf, galleryClosesAtOnceRestored } from "src/plans/gallery-schedule";
import { galleryStateOf } from "src/plans/plans.constants";
import { withPresentRelation } from "src/prisma/present-relation";
import { PrismaService } from "src/prisma/prisma.service";
import { findReportIdsAbout, isOwnEvent } from "../own-case";
import {
  EventDetailResponseDto,
  EventListResponseDto,
  EventMemberDto,
  EventMemberListResponseDto,
  EventOpenReportsDto,
  EventPersonDto,
  EventSummaryDto,
} from "./dto/event-lookup-response.dto";
import { SearchEventsQueryDto } from "./dto/search-events-query.dto";
import { coverVersionOf } from "./event-covers";
import { eventLossAfter } from "./event-loss";
import { newestEventReportAt } from "./event-state";
import { escapeLike, LookupSearch, parseLookupSearch } from "./lookup-search";

const personSelect = {
  id: true,
  details: { select: { name: true, username: true } },
} satisfies Prisma.UserSelect;

/** Organizers an event's page lists apart; the others are in the pages of members. */
const LISTED_ORGANIZERS = 50;

const memberSelect = {
  id: true,
  accessLevel: true,
  createdAt: true,
  user: { select: { ...personSelect, suspendedAt: true, deletionStartedAt: true } },
} satisfies Prisma.EventAccessSelect;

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

const toMember = (member: Prisma.EventAccessGetPayload<{ select: typeof memberSelect }>): EventMemberDto => ({
  ...toPerson(member.user),
  accessLevel: member.accessLevel,
  joinedAt: member.createdAt,
  suspendedAt: member.user.suspendedAt,
  deletionStartedAt: member.user.deletionStartedAt,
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
      this.countOpenReports(eventIds, moderatorId),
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

  /** One event, with who is in it and what is open about it. */
  async open(moderatorId: string, eventId: string): Promise<EventDetailResponseDto> {
    const event = await this.prisma.event.findUnique({ where: { id: eventId } });
    if (!event) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));

    const [limits, usage, openReports, organizers, members, onceDecided] = await Promise.all([
      this.eventPlanService.limitsOf(event),
      this.eventPlanService.usageFor([eventId]),
      this.openReportsByQueue(eventId, moderatorId),
      this.prisma.eventAccess.findMany({
        where: { eventId, accessLevel: AccessLevel.ORGANIZER },
        select: memberSelect,
        orderBy: KEYSET_ORDER_BY_OLDEST,
        take: LISTED_ORGANIZERS,
      }),
      this.pageOfMembers(eventId, {}),
      this.onceDecided(eventId, moderatorId),
    ]);
    this.logger.info({ event: "event.viewed", eventId, moderatorId, audit: true }, "A moderator opened an event");
    return {
      ...toSummary(event, limits, usage.get(eventId)!),
      date: calendarDateOf(event.date),
      galleryWindowDays: event.galleryWindowDays,
      galleryClosedAt: event.galleryClosedAt,
      galleryClosesAtOnceRestored: event.suspendedAt && galleryClosesAtOnceRestored(event),
      deactivatedAt: event.deactivatedAt,
      coverVersion: coverVersionOf(event.coverS3Key),
      ...onceDecided,
      openReports,
      organizers: withPresentRelation(organizers, "user").map(toMember),
      members,
    };
  }

  /** The members of an event in every role, the first joined first. */
  async listMembers(
    moderatorId: string,
    eventId: string,
    query: CursorPageQueryDto,
  ): Promise<EventMemberListResponseDto> {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true } });
    if (!event) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));

    const page = await this.pageOfMembers(eventId, query);
    this.logger.info(
      {
        event: "event.members.listed",
        eventId,
        moderatorId,
        userIds: page.items.map(({ userId }) => userId),
        audit: true,
      },
      "A moderator listed an event's members",
    );
    return page;
  }

  private async pageOfMembers(eventId: string, query: CursorPageQueryDto): Promise<EventMemberListResponseDto> {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const members = await this.prisma.eventAccess.findMany({
      where: { AND: [{ eventId }, ...keysetAfterOldest(query.cursor)] },
      select: memberSelect,
      orderBy: KEYSET_ORDER_BY_OLDEST,
      take: limit + 1,
    });
    const page = toKeysetPage(members, limit);
    return { items: withPresentRelation(page.items, "user").map(toMember), nextCursor: page.nextCursor };
  }

  /**
   * What a decision on the event would delete and dismiss, for the page to warn
   * of and send back. Null for a moderator who has to leave it to another one:
   * every open report keeps its own photo, or the event nobody is in, so it
   * would say what one about them is about. Whoever may decide always sees it.
   */
  private async onceDecided(
    eventId: string,
    moderatorId: string,
  ): Promise<
    Pick<EventDetailResponseDto, "lossIfRestored" | "lossIfReviewEnds" | "lossIfSuspended" | "newestEventReportAt">
  > {
    if (await isOwnEvent(this.prisma, moderatorId, eventId)) {
      return { lossIfRestored: null, lossIfReviewEnds: null, lossIfSuspended: null, newestEventReportAt: null };
    }
    const [lossIfRestored, lossIfReviewEnds, lossIfSuspended, newestReportAt] = await Promise.all([
      eventLossAfter(this.prisma, eventId, "RESTORE"),
      eventLossAfter(this.prisma, eventId, "END_REVIEW"),
      eventLossAfter(this.prisma, eventId, "SUSPEND"),
      newestEventReportAt(this.prisma, eventId),
    ]);
    return { lossIfRestored, lossIfReviewEnds, lossIfSuspended, newestEventReportAt: newestReportAt };
  }

  /**
   * Without the ones about the moderator who asks, here and in
   * countOpenReports: which queue theirs is in tells them what it is about
   * (docs/moderation.md §8). GET /admin/reports lists them.
   */
  private async openReportsByQueue(eventId: string, moderatorId: string): Promise<EventOpenReportsDto> {
    const aboutThem = await findReportIdsAbout(this.prisma, moderatorId);
    const rows = await this.prisma.report.groupBy({
      by: ["queue"],
      where: { eventId, status: ReportStatus.OPEN, id: { notIn: aboutThem } },
      _count: { _all: true },
    });
    const inQueue = (queue: ReportQueue) => rows.find((row) => row.queue === queue)?._count._all ?? 0;
    return { organizers: inQueue(ReportQueue.ORGANIZERS), platform: inQueue(ReportQueue.PLATFORM) };
  }

  /** Each event's longest-standing organizer. */
  private async findHosts(eventIds: string[]): Promise<Map<string, EventPersonDto>> {
    const organizers = await this.prisma.eventAccess.findMany({
      where: { eventId: { in: eventIds }, accessLevel: AccessLevel.ORGANIZER },
      select: { eventId: true, user: { select: personSelect } },
      orderBy: KEYSET_ORDER_BY_OLDEST,
      distinct: ["eventId"],
    });
    return new Map(withPresentRelation(organizers, "user").map(({ eventId, user }) => [eventId, toPerson(user)]));
  }

  private async countOpenReports(eventIds: string[], moderatorId: string): Promise<Map<string | null, number>> {
    const aboutThem = await findReportIdsAbout(this.prisma, moderatorId);
    const rows = await this.prisma.report.groupBy({
      by: ["eventId"],
      where: { eventId: { in: eventIds }, status: ReportStatus.OPEN, id: { notIn: aboutThem } },
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.eventId, row._count._all]));
  }
}
