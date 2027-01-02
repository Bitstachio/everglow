import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, ReportStatus } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { CursorPageQueryDto } from "src/common/pagination/cursor-page-query.dto";
import { KEYSET_ORDER_BY, keysetAfter, toKeysetPage } from "src/common/pagination/keyset-cursor";
import { DEFAULT_PAGE_SIZE } from "src/common/pagination/pagination.constants";
import { eventStatusOf } from "src/events/events.constants";
import { galleryStateOf } from "src/plans/plans.constants";
import { withPresentRelation } from "src/prisma/present-relation";
import { PrismaService } from "src/prisma/prisma.service";
import { normalizeUsername } from "src/users/username";
import { findReportIdsAbout, findReportsAbout } from "../own-case";
import { findAccountIdsOf } from "../platform-team";
import { withReplacementOutcome } from "../replaced-reports";
import {
  AccountDetailResponseDto,
  AccountEventBanDto,
  AccountEventListResponseDto,
  AccountListResponseDto,
  AccountSummaryDto,
  ReportCountsDto,
} from "./dto/account-lookup-response.dto";
import { AccountStatus, SearchAccountsQueryDto } from "./dto/search-accounts-query.dto";
import { escapeLike, LookupSearch, parseLookupSearch } from "./lookup-search";
import { reportsAboutUser } from "./platform-report-filters";

/** Bans an account's page lists; `eventBanCount` has them all. */
const LISTED_BANS = 50;

const accountSelect = {
  id: true,
  createdAt: true,
  suspendedAt: true,
  deletionStartedAt: true,
  details: { select: { name: true, username: true } },
} satisfies Prisma.UserSelect;

type FoundAccount = Prisma.UserGetPayload<{ select: typeof accountSelect }>;

const WITH_STATUS: Record<AccountStatus, Prisma.UserWhereInput> = {
  ACTIVE: { suspendedAt: null, deletionStartedAt: null },
  SUSPENDED: { suspendedAt: { not: null } },
  DELETING: { deletionStartedAt: { not: null } },
};

const matching = (search: LookupSearch): Prisma.UserWhereInput =>
  "id" in search
    ? search
    : { details: { username: { contains: escapeLike(normalizeUsername(search.text).replace(/^@/, "")) } } };

/** Named one by one, so a column added to the select isn't sent by itself. */
const toSummary = (account: FoundAccount, eventCount: number): AccountSummaryDto => ({
  id: account.id,
  name: account.details?.name ?? null,
  username: account.details?.username ?? null,
  createdAt: account.createdAt,
  suspendedAt: account.suspendedAt,
  deletionStartedAt: account.deletionStartedAt,
  eventCount,
});

const countReports = (rows: { status: ReportStatus; count: number }[]): ReportCountsDto => {
  const sum = (status?: ReportStatus) =>
    rows.filter((row) => !status || row.status === status).reduce((total, row) => total + row.count, 0);
  return {
    total: sum(),
    open: sum(ReportStatus.OPEN),
    upheld: sum(ReportStatus.ACTIONED),
    dismissed: sum(ReportStatus.DISMISSED),
  };
};

/**
 * Finds accounts for a platform moderator (docs/moderation.md §8). Read-only.
 * Every lookup is logged with the moderator's id and the accounts shown, never
 * with what was typed: that can be a person's name.
 */
@Injectable()
export class AccountLookupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /** Accounts by username or id, the newest first. */
  async search(moderatorId: string, query: SearchAccountsQueryDto): Promise<AccountListResponseDto> {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const search = query.q === undefined ? undefined : parseLookupSearch(query.q);
    const accounts = await this.prisma.user.findMany({
      where: {
        AND: [
          ...(search ? [matching(search)] : []),
          ...(query.status ? [WITH_STATUS[query.status]] : []),
          ...keysetAfter(query.cursor),
        ],
      },
      select: accountSelect,
      orderBy: KEYSET_ORDER_BY,
      take: limit + 1,
    });

    const page = toKeysetPage(accounts, limit);
    const userIds = page.items.map((account) => account.id);
    const [events, reports] = await Promise.all([
      this.countEvents(userIds),
      this.countReportsReceived(userIds, moderatorId),
    ]);
    this.logger.info(
      {
        event: "user.listed",
        moderatorId,
        userIds,
        searchedBy: search && ("id" in search ? "id" : "username"),
        status: query.status,
        audit: true,
      },
      "A moderator looked up accounts",
    );
    return {
      items: page.items.map((account) => ({
        ...toSummary(account, events.get(account.id) ?? 0),
        reportsReceivedCount: reports.get(account.id) ?? 0,
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** One account, with what it did and what was said about it. */
  async open(moderatorId: string, userId: string): Promise<AccountDetailResponseDto> {
    const account = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { ...accountSelect, termsAcceptedAt: true },
    });
    if (!account) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("User", "ID", userId));

    const ownAccountIds = await findAccountIdsOf(this.prisma, moderatorId);
    const isOwn = ownAccountIds.includes(userId);
    const latestBans = this.latestBans(userId);
    const [events, eventCounts, reportsReceived, reportsFiled, blocksMade, blocksReceived, eventBanCount, eventBans] =
      await Promise.all([
        this.pageOfEvents(userId, {}),
        this.countEvents([userId]),
        this.reportsAbout(userId, moderatorId, isOwn),
        this.reportsFiledBy(userId, moderatorId),
        // Nobody is told who blocked them (docs/moderation.md §6), a moderator included.
        this.prisma.userBlock.count({ where: { blockerId: userId, blockedId: { notIn: ownAccountIds } } }),
        isOwn ? null : this.prisma.userBlock.count({ where: { blockedId: userId } }),
        // After the list, so an event deleted meanwhile is in neither.
        latestBans.then(() => this.prisma.eventBan.count({ where: { userId } })),
        latestBans,
      ]);
    this.logger.info({ event: "user.viewed", userId, moderatorId, audit: true }, "A moderator opened an account");
    return {
      ...toSummary(account, eventCounts.get(userId) ?? 0),
      termsAcceptedAt: account.termsAcceptedAt,
      reportsReceived,
      reportsFiled,
      blocksMade,
      blocksReceived,
      eventBanCount,
      eventBans,
      events,
    };
  }

  /** The events an account is in, the last joined first. */
  async listEvents(
    moderatorId: string,
    userId: string,
    query: CursorPageQueryDto,
  ): Promise<AccountEventListResponseDto> {
    const account = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!account) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("User", "ID", userId));

    const page = await this.pageOfEvents(userId, query);
    this.logger.info(
      {
        event: "user.events.listed",
        userId,
        moderatorId,
        eventIds: page.items.map(({ eventId }) => eventId),
        audit: true,
      },
      "A moderator listed an account's events",
    );
    return page;
  }

  private async pageOfEvents(userId: string, query: CursorPageQueryDto): Promise<AccountEventListResponseDto> {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const memberships = await this.prisma.eventAccess.findMany({
      where: { AND: [{ userId }, ...keysetAfter(query.cursor)] },
      select: {
        id: true,
        createdAt: true,
        accessLevel: true,
        event: {
          select: {
            id: true,
            title: true,
            suspendedAt: true,
            underReviewAt: true,
            galleryOpensAt: true,
            galleryClosesAt: true,
            galleryClosedAt: true,
          },
        },
      },
      orderBy: KEYSET_ORDER_BY,
      take: limit + 1,
    });
    const page = toKeysetPage(memberships, limit);
    return {
      items: withPresentRelation(page.items, "event").map(({ event, accessLevel, createdAt }) => ({
        eventId: event.id,
        title: event.title,
        status: eventStatusOf(event),
        galleryState: galleryStateOf(event),
        accessLevel,
        joinedAt: createdAt,
      })),
      nextCursor: page.nextCursor,
    };
  }

  private async latestBans(userId: string): Promise<AccountEventBanDto[]> {
    const bans = await this.prisma.eventBan.findMany({
      where: { userId },
      select: { createdAt: true, event: { select: { id: true, title: true } } },
      orderBy: KEYSET_ORDER_BY,
      take: LISTED_BANS,
    });
    return withPresentRelation(bans, "event").map(({ createdAt, event }) => ({
      eventId: event.id,
      title: event.title,
      bannedAt: createdAt,
    }));
  }

  /**
   * Counted as GET /admin/reports lists them, which the number leads to. On
   * their own account a moderator gets every report about them, those about an
   * event they organize as well. On another account those are left out: one on
   * a cover this person set would tell the moderator that theirs is about the
   * event (docs/moderation.md §8).
   */
  private async reportsAbout(userId: string, moderatorId: string, isOwn: boolean): Promise<ReportCountsDto> {
    const aboutThem = await findReportIdsAbout(this.prisma, moderatorId);
    if (isOwn) {
      const own = await this.prisma.report.findMany({ where: { id: { in: aboutThem } } });
      return countReports((await withReplacementOutcome(this.prisma, own)).map(({ status }) => ({ status, count: 1 })));
    }
    const rows = await this.prisma.report.groupBy({
      by: ["status"],
      where: { AND: [{ id: { notIn: aboutThem } }, reportsAboutUser(userId)] },
      _count: { _all: true },
    });
    return countReports(rows.map(({ status, _count }) => ({ status, count: _count._all })));
  }

  /**
   * The reports an account filed, without the ones about the moderator who
   * asks: a count that went up with a report about them would say who filed
   * it, which stays shut to them (docs/moderation.md §8). Read one by one,
   * since whom a report is about takes more than its row; the daily limit
   * keeps them few.
   */
  private async reportsFiledBy(userId: string, moderatorId: string): Promise<ReportCountsDto> {
    const reports = await this.prisma.report.findMany({
      where: { reporterId: userId },
      select: {
        id: true,
        status: true,
        targetType: true,
        eventId: true,
        reportedUserId: true,
        evidence: { select: { subjectUserId: true } },
      },
    });
    const aboutThem = await findReportsAbout(this.prisma, moderatorId, reports);
    return countReports(reports.filter(({ id }) => !aboutThem.has(id)).map(({ status }) => ({ status, count: 1 })));
  }

  private async countEvents(userIds: string[]): Promise<Map<string, number>> {
    const rows = await this.prisma.eventAccess.groupBy({
      by: ["userId"],
      where: { userId: { in: userIds } },
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.userId, row._count._all]));
  }

  /** reportsAbout for every account of a page, in one go. */
  private async countReportsReceived(userIds: string[], moderatorId: string): Promise<Map<string | null, number>> {
    const aboutThem = await findReportIdsAbout(this.prisma, moderatorId);
    const [named, theirPhotoOrCover] = await Promise.all([
      this.prisma.report.groupBy({
        by: ["reportedUserId"],
        where: { reportedUserId: { in: userIds }, id: { notIn: aboutThem } },
        _count: { _all: true },
      }),
      this.prisma.reportEvidence.findMany({
        where: { subjectUserId: { in: userIds }, reportId: { notIn: aboutThem } },
        select: { subjectUserId: true, report: { select: { reportedUserId: true } } },
      }),
    ]);
    const received = new Map(named.map((row) => [row.reportedUserId, row._count._all]));
    for (const { subjectUserId, report } of withPresentRelation(theirPhotoOrCover, "report")) {
      // Most name the same person as their evidence, and are counted already.
      if (report.reportedUserId === subjectUserId) continue;
      received.set(subjectUserId, (received.get(subjectUserId) ?? 0) + 1);
    }
    for (const ownId of await findAccountIdsOf(this.prisma, moderatorId)) {
      if (userIds.includes(ownId)) received.set(ownId, aboutThem.length);
    }
    return received;
  }
}
