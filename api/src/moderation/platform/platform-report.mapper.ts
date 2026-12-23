import { Report, ReportEvidence } from "generated/prisma/client";
import { KeysetPage } from "src/common/pagination/keyset-cursor";
import { ReportMapper } from "../mappers/report.mapper";
import { dueAtOf } from "../report-deadlines";
import {
  PlatformReportListItemDto,
  PlatformReportListResponseDto,
  PlatformReportResponseDto,
} from "./dto/platform-report-response.dto";
import { ReportAboutCallerDto } from "./dto/report-about-caller.dto";

export type ReportWithEvidence = Report & { evidence: ReportEvidence | null };

/** A report about the moderator who asks, and whether it waits for another one. */
export interface ReportAboutCaller {
  report: Report;
  waitsForAnotherModerator: boolean;
}

/** A page of a queue: the reports about the caller are kept apart from those they may read. */
export interface PlatformReportPage extends KeysetPage<ReportWithEvidence> {
  aboutCaller: ReportAboutCaller[];
}

export class PlatformReportMapper {
  /** A report on a queue page: no authority reference, which only the report's own page shows. */
  static toListItemDto(report: ReportWithEvidence): PlatformReportListItemDto {
    const { evidence } = report;
    return {
      ...ReportMapper.toResponseDto(report),
      eventTitle: report.eventTitle,
      reporterId: report.reporterId,
      closedReason: report.closedReason,
      closedByRole: report.closedByRole,
      resolvedById: report.resolvedById,
      escalationReasons: report.escalationReasons,
      escalatedAt: report.escalatedAt,
      removalDueAt: report.removalDueAt,
      dueAt: dueAtOf(report),
      authorityReportedAt: report.authorityReportedAt,
      holdUntil: report.holdUntil,
      holdReason: report.holdReason,
      evidence: evidence && {
        quarantined: evidence.evidenceS3Key !== null,
        sha256: evidence.sha256,
        contentType: evidence.contentType,
        sizeBytes: evidence.sizeBytes,
        subjectUserId: evidence.subjectUserId,
        subjectUsername: evidence.subjectUsername,
      },
    };
  }

  static toResponseDto(
    report: ReportWithEvidence,
    now: Pick<PlatformReportResponseDto, "lossIfDismissed" | "newestTargetReportAt" | "eventHasAnotherCover">,
  ): PlatformReportResponseDto {
    return {
      ...PlatformReportMapper.toListItemDto(report),
      authorityReference: report.authorityReference,
      ...now,
      photosDeletedIfDismissed: now.lossIfDismissed && now.lossIfDismissed.photos,
    };
  }

  // Only what it takes to hand the report on: the rest could tell who filed it.
  static toAboutCallerDto({ report, waitsForAnotherModerator }: ReportAboutCaller): ReportAboutCallerDto {
    return {
      id: report.id,
      status: report.status,
      createdAt: report.createdAt,
      removalDueAt: report.removalDueAt,
      waitsForAnotherModerator,
    };
  }

  static toListResponseDto(page: PlatformReportPage): PlatformReportListResponseDto {
    return {
      items: page.items.map((report) => PlatformReportMapper.toListItemDto(report)),
      aboutCaller: page.aboutCaller.map((own) => PlatformReportMapper.toAboutCallerDto(own)),
      nextCursor: page.nextCursor,
    };
  }
}
