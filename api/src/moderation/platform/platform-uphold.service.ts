import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import {
  Prisma,
  Report,
  ReportActorRole,
  ReportClosedReason,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { ApiException } from "src/common/errors/api.exception";
import type { MemberPhotos } from "src/events/event-membership";
import { PrismaService } from "src/prisma/prisma.service";
import { recordAdminAction } from "../admin-audit";
import { PLATFORM_RESOLUTION_ACTIONS } from "../moderation.constants";
import { isModeratorReport } from "../moderator-reports";
import { assertNotAboutModerator, assertNotOwnCase, assertNotOwnEvent } from "../own-case";
import { lockEventReports } from "../report-closure";

/**
 * UPHOLD: a report about a member or an event was right, and what it is about
 * has already been dealt with (docs/moderation.md §3). For the reports that
 * closes nothing else: about child safety, or about a moderator. No removal
 * can say that: Remove Member refuses the event's only organizer and an account
 * that is gone, and a report about the event has no removal at all. Dismissing
 * a true report would leave a false record of a legal matter.
 */
@Injectable()
export class PlatformUpholdService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(PlatformUpholdService.name);
  }

  /**
   * Closes the report as ACTIONED, with what was done as its reason. It closes
   * this report alone: each child-safety report may have to go to the
   * authorities, so each gets its own look. It removes nothing, tells nobody,
   * and doesn't ask for an authority report, which a moderator may rightly
   * find isn't due.
   */
  async uphold(reportId: string, moderatorId: string, memberPhotos?: MemberPhotos): Promise<void> {
    const report = await this.prisma.report.findUnique({
      where: { id: reportId },
      include: { evidence: { select: { subjectUserId: true } } },
    });
    if (!report) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Report", "ID", reportId));
    const refusal = () => new ApiException("CANNOT_RESOLVE_OWN_REPORT", { reportId });
    // First of all: any other answer would tell a reported moderator what kind
    // of report theirs is.
    const isAboutThem = await assertNotAboutModerator(this.prisma, moderatorId, report, refusal);
    if (memberPhotos) {
      throw new BadRequestException(
        RESPONSE_TEMPLATES.INVALID_VALUE("photos", memberPhotos, "sent only with REMOVE_MEMBER"),
      );
    }
    if (report.status !== ReportStatus.OPEN) throw new ApiException("REPORT_ALREADY_RESOLVED", { reportId });
    if (!(await this.isForUphold(report))) {
      throw new BadRequestException(
        RESPONSE_TEMPLATES.INVALID_VALUE(
          "action",
          PLATFORM_RESOLUTION_ACTIONS.UPHOLD,
          "used on reports about a member or an event only, for child safety or about a moderator, and never on an " +
            "intimate image",
        ),
      );
    }

    const { upheld, ownCase } = await this.prisma.$transaction(async (tx) => {
      await lockEventReports(tx, report.eventId);
      const reports = { id: reportId };
      const { targetType, eventId } = report;
      // One about them that got this far is about every other moderator too, so it is nobody else's to decide.
      const ownCase =
        isAboutThem ||
        (targetType === ReportTargetType.EVENT && eventId
          ? await assertNotOwnEvent(tx, moderatorId, eventId, reports, refusal)
          : await assertNotOwnCase(tx, moderatorId, { reports }, refusal));
      const closedReason =
        report.targetType === ReportTargetType.EVENT
          ? await this.whatWasDoneToTheEvent(tx, report)
          : await this.whatWasDoneToTheMember(tx, report);

      const [upheld] = await tx.report.updateManyAndReturn({
        where: { id: reportId, status: ReportStatus.OPEN },
        data: {
          status: ReportStatus.ACTIONED,
          closedReason,
          closedByRole: ReportActorRole.PLATFORM,
          resolvedById: moderatorId,
          resolvedAt: new Date(),
        },
      });
      if (!upheld) throw new ApiException("REPORT_ALREADY_RESOLVED", { reportId });

      await recordAdminAction(tx, {
        action: "REPORT_UPHELD",
        actorId: moderatorId,
        reportId,
        eventId: upheld.eventId,
        ownCase,
        details: { closedReason, authorityReported: upheld.authorityReportedAt !== null },
      });
      return { upheld, ownCase };
    });

    this.logger.info(
      {
        event: "report.resolved",
        reportId,
        eventId: upheld.eventId,
        moderatorId,
        targetType: upheld.targetType,
        photoId: null,
        reportedUserId: upheld.reportedUserId,
        action: PLATFORM_RESOLUTION_ACTIONS.UPHOLD,
        resolution: upheld.status,
        closedReason: upheld.closedReason,
        closedByRole: upheld.closedByRole,
        closedReports: 1,
        authorityReported: upheld.authorityReportedAt !== null,
        ownCase,
        audit: true,
      },
      "Report upheld by the platform",
    );
  }

  /**
   * An image has a removal that upholds its report, also once it is gone. An
   * intimate one needs it even when the event is suspended: it takes the cover
   * down, and every identical photo with it.
   */
  private async isForUphold(report: Report): Promise<boolean> {
    if (report.targetType === ReportTargetType.PHOTO) return false;
    if (report.reason === ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE) return false;
    return report.reason === ReportReason.CHILD_SAFETY || (await isModeratorReport(this.prisma, report));
  }

  private async whatWasDoneToTheEvent(tx: Prisma.TransactionClient, report: Report): Promise<ReportClosedReason> {
    // Read under the lock: a suspension or a restore that came first is seen.
    const event = report.eventId
      ? await tx.event.findUnique({ where: { id: report.eventId }, select: { suspendedAt: true } })
      : null;
    if (!event) return ReportClosedReason.EVENT_DELETED;
    if (event.suspendedAt) return ReportClosedReason.EVENT_SUSPENDED;
    throw new ApiException("REPORTED_EVENT_STILL_ACTIVE", { reportId: report.id });
  }

  /**
   * A member who only left isn't dealt with: the invitation link lets them back
   * in. Remove Member bans them, and upholds the report by itself.
   */
  private async whatWasDoneToTheMember(tx: Prisma.TransactionClient, report: Report): Promise<ReportClosedReason> {
    const { eventId, reportedUserId } = report;
    const member = reportedUserId
      ? await tx.user.findUnique({ where: { id: reportedUserId }, select: { id: true, suspendedAt: true } })
      : null;
    if (!member) return ReportClosedReason.ACCOUNT_DELETED;
    if (member.suspendedAt) return ReportClosedReason.ACCOUNT_SUSPENDED;
    if (!eventId) return ReportClosedReason.EVENT_DELETED;

    const inEvent = { userId_eventId: { userId: member.id, eventId } };
    const ban = await tx.eventBan.findUnique({ where: { eventId_userId: { eventId, userId: member.id } } });
    if (ban && !(await tx.eventAccess.findUnique({ where: inEvent }))) return ReportClosedReason.MEMBER_REMOVED;
    throw new ApiException("REPORTED_MEMBER_STILL_ACTIVE", { reportId: report.id });
  }
}
