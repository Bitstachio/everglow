import { Injectable } from "@nestjs/common";
import { Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { KEYSET_ORDER_BY, keysetAfter, toKeysetPage } from "src/common/pagination/keyset-cursor";
import { DEFAULT_PAGE_SIZE } from "src/common/pagination/pagination.constants";
import { PrismaService } from "src/prisma/prisma.service";
import { normalizeUsername } from "src/users/username";
import { AccountListResponseDto, AccountSummaryDto } from "./dto/account-lookup-response.dto";
import { AccountStatus, SearchAccountsQueryDto } from "./dto/search-accounts-query.dto";
import { escapeLike, LookupSearch, parseLookupSearch } from "./lookup-search";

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
    const [events, reports] = await Promise.all([this.countEvents(userIds), this.countReportsReceived(userIds)]);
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

  private async countEvents(userIds: string[]): Promise<Map<string, number>> {
    const rows = await this.prisma.eventAccess.groupBy({
      by: ["userId"],
      where: { userId: { in: userIds } },
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.userId, row._count._all]));
  }

  private async countReportsReceived(userIds: string[]): Promise<Map<string | null, number>> {
    const rows = await this.prisma.report.groupBy({
      by: ["reportedUserId"],
      where: { reportedUserId: { in: userIds } },
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.reportedUserId, row._count._all]));
  }
}
