import { Report } from "generated/prisma/client";
import { KeysetPage } from "src/common/pagination/keyset-cursor";
import { ReportListResponseDto } from "../dto/report-list-response.dto";
import { ReportReceiptResponseDto } from "../dto/report-receipt-response.dto";
import { ReportResponseDto } from "../dto/report-response.dto";

export class ReportMapper {
  // Only what the reporter gave: not the queue, which would tell them an
  // organizer dismissed or sat on it (docs/moderation.md §13).
  static toReceiptDto(report: Report): ReportReceiptResponseDto {
    return {
      id: report.id,
      targetType: report.targetType,
      reason: report.reason,
      note: report.note,
      status: report.status,
      createdAt: report.createdAt,
    };
  }

  // Who filed it, and why or by whom it was closed, stay behind on purpose: see ReportResponseDto.
  static toResponseDto(report: Report): ReportResponseDto {
    return {
      id: report.id,
      eventId: report.eventId,
      targetType: report.targetType,
      photoId: report.photoId,
      reportedUserId: report.reportedUserId,
      reason: report.reason,
      note: report.note,
      status: report.status,
      queue: report.queue,
      resolvedAt: report.resolvedAt,
      createdAt: report.createdAt,
    };
  }

  static toListResponseDto(page: KeysetPage<Report>): ReportListResponseDto {
    return {
      items: page.items.map((report) => ReportMapper.toResponseDto(report)),
      nextCursor: page.nextCursor,
    };
  }
}
