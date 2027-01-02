import { Injectable } from "@nestjs/common";
import { AdminAuditEntry, Prisma, ReportStatus, ReportTargetType } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { KEYSET_ORDER_BY, keysetAfter, toKeysetPage } from "src/common/pagination/keyset-cursor";
import { DEFAULT_PAGE_SIZE } from "src/common/pagination/pagination.constants";
import { PrismaService } from "src/prisma/prisma.service";
import { findOwnAccountIds, findOwnEventIds, findReportIdsAbout } from "../own-case";
import { findAuditAccounts, findAuditStaff } from "./audit-accounts";
import {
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
   * What moderators did, newest first, but for what others did in the caller's
   * own case (exceptOwnCases). It is left out by the query, not from the page
   * after it, so no filter, short page or cursor shows that there was
   * something.
   */
  async list(moderatorId: string, query: ListAdminAuditQueryDto): Promise<AdminAuditListResponseDto> {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const after = keysetAfter(query.cursor);
    const notOwnCase = await this.exceptOwnCases(moderatorId);
    const entries = await this.prisma.adminAuditEntry.findMany({
      where: {
        AND: [
          {
            actorId: query.actorId,
            action: query.action && { in: query.action },
            createdAt: { gte: query.createdAfter, lte: query.createdBefore },
          },
          { OR: [{ actorId: moderatorId }, notOwnCase] },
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

  /**
   * Leaves out what was done to a report about the caller, whose hold, reason
   * or report to the police GET /admin/reports keeps from them, and to an OPEN
   * report they filed, an event or an account that is their own case: nobody
   * follows a case they have to stay out of. What counts is whose case it is now, as for a decision on it.
   */
  private async exceptOwnCases(moderatorId: string): Promise<Prisma.AdminAuditEntryWhereInput> {
    const [aboutCaller, eventIds, accountIds] = await Promise.all([
      findReportIdsAbout(this.prisma, moderatorId),
      findOwnEventIds(this.prisma, moderatorId),
      findOwnAccountIds(this.prisma, moderatorId),
    ]);
    const ownReports = await this.prisma.report.findMany({
      where: {
        OR: [
          { status: ReportStatus.OPEN, reporterId: moderatorId },
          // A verdict on a report about the event is a decision on the event. One about somebody in it isn't.
          { eventId: { in: eventIds }, targetType: ReportTargetType.EVENT },
        ],
      },
      select: { id: true },
    });
    const reportIds = [...aboutCaller, ...ownReports.map(({ id }) => id)];
    // `notIn` alone would drop the entries that have none: NULL is not "not in" anything.
    return {
      AND: [
        { OR: [{ reportId: null }, { reportId: { notIn: reportIds } }] },
        { OR: [{ reportId: { not: null } }, { eventId: null }, { eventId: { notIn: eventIds } }] },
        { OR: [{ targetUserId: null }, { targetUserId: { notIn: accountIds } }] },
      ],
    };
  }

  /** Looks up what the ids lead to today. Whatever is gone keeps its id and no name. */
  private async describe(entries: AdminAuditEntry[]): Promise<AdminAuditEntryResponseDto[]> {
    const [staff, account, reports, events] = await Promise.all([
      findAuditStaff(this.prisma, present(entries.map((entry) => entry.actorId))),
      findAuditAccounts(this.prisma, present(entries.map((entry) => entry.targetUserId))),
      this.prisma.report.findMany({
        where: { id: { in: present(entries.map((entry) => entry.reportId)) } },
        select: { id: true, reason: true, targetType: true, eventTitle: true },
      }),
      this.prisma.event.findMany({
        where: { id: { in: present(entries.map((entry) => entry.eventId)) } },
        select: { id: true, title: true },
      }),
    ]);
    const [reportOf, eventOf] = [byId(reports), byId(events)];

    return entries.map((entry) => {
      const report = entry.reportId ? reportOf.get(entry.reportId) : undefined;
      return {
        id: entry.id,
        createdAt: entry.createdAt,
        action: entry.action,
        actor: staff(entry.actorId),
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
