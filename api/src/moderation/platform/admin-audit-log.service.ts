import { Injectable } from "@nestjs/common";
import { AdminAuditEntry, Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { KEYSET_ORDER_BY, keysetAfter, toKeysetPage } from "src/common/pagination/keyset-cursor";
import { DEFAULT_PAGE_SIZE } from "src/common/pagination/pagination.constants";
import { PrismaService } from "src/prisma/prisma.service";
import { findReportIdsAbout } from "../own-case";
import {
  AdminAuditAccountDto,
  AdminAuditDetailsDto,
  AdminAuditEntryResponseDto,
  AdminAuditListResponseDto,
} from "./dto/admin-audit-response.dto";
import { ListAdminAuditQueryDto } from "./dto/list-admin-audit-query.dto";

const present = (ids: (string | null)[]): string[] => [...new Set(ids.filter((id) => id !== null))];

const byId = <T extends { id: string }>(rows: T[]): Map<string, T> => new Map(rows.map((row) => [row.id, row]));

/** Reads the permanent audit log (docs/moderation.md §8). recordAdminAction writes it, and nothing changes it. */
@Injectable()
export class AdminAuditLogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * What moderators did, newest first. What others did to a report about the
   * caller is left out: a hold, a reason or a report to the police on it would
   * tell them what GET /admin/reports keeps from them. It is left out by the
   * query, not from the page after it, so no filter, short page or cursor
   * shows that there was something.
   */
  async list(moderatorId: string, query: ListAdminAuditQueryDto): Promise<AdminAuditListResponseDto> {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const after = keysetAfter(query.cursor);
    const aboutCaller = await findReportIdsAbout(this.prisma, moderatorId);
    const entries = await this.prisma.adminAuditEntry.findMany({
      where: {
        AND: [
          {
            actorId: query.actorId,
            action: query.action && { in: query.action },
            createdAt: { gte: query.createdAfter, lte: query.createdBefore },
          },
          // `notIn` alone would drop the entries with no report: NULL is not "not in" anything.
          { OR: [{ reportId: null }, { reportId: { notIn: aboutCaller } }, { actorId: moderatorId }] },
          ...after,
        ],
      },
      orderBy: KEYSET_ORDER_BY,
      take: limit + 1,
    });
    const page = toKeysetPage(entries, limit);

    this.logger.info(
      {
        event: "admin.audit_log.listed",
        moderatorId,
        actorId: query.actorId,
        actions: query.action,
        entries: page.items.length,
        audit: true,
      },
      "A moderator read the audit log",
    );
    return { items: await this.describe(page.items), nextCursor: page.nextCursor };
  }

  /** Looks up what the ids lead to today. Whatever is gone keeps its id and no name. */
  private async describe(entries: AdminAuditEntry[]): Promise<AdminAuditEntryResponseDto[]> {
    const [users, reports, events] = await Promise.all([
      this.prisma.user.findMany({
        // An account on its way out is out of sight (docs/account-deletion.md §5).
        where: {
          id: { in: present(entries.flatMap((entry) => [entry.actorId, entry.targetUserId])) },
          deletionStartedAt: null,
        },
        select: { id: true, details: { select: { name: true, username: true } } },
      }),
      this.prisma.report.findMany({
        where: { id: { in: present(entries.map((entry) => entry.reportId)) } },
        select: { id: true, reason: true, targetType: true, eventTitle: true },
      }),
      this.prisma.event.findMany({
        where: { id: { in: present(entries.map((entry) => entry.eventId)) } },
        select: { id: true, title: true },
      }),
    ]);
    const [userOf, reportOf, eventOf] = [byId(users), byId(reports), byId(events)];
    const account = (id: string): AdminAuditAccountDto => {
      const details = userOf.get(id)?.details;
      return { id, name: details?.name ?? null, username: details?.username ?? null };
    };

    return entries.map((entry) => {
      const report = entry.reportId ? reportOf.get(entry.reportId) : undefined;
      return {
        id: entry.id,
        createdAt: entry.createdAt,
        action: entry.action,
        actor: account(entry.actorId),
        report: entry.reportId
          ? { id: entry.reportId, reason: report?.reason ?? null, targetType: report?.targetType ?? null }
          : null,
        event: entry.eventId
          ? { id: entry.eventId, title: eventOf.get(entry.eventId)?.title ?? report?.eventTitle ?? null }
          : null,
        account: entry.targetUserId ? account(entry.targetUserId) : null,
        ownCase: entry.ownCase,
        // Written by recordAdminAction alone, whose types these fields mirror.
        details: entry.details as (Prisma.JsonObject & AdminAuditDetailsDto) | null,
      };
    });
  }
}
