import { ApiProperty } from "@nestjs/swagger";
import { ReportQueue, ReportReason, ReportStatus, ReportTargetType } from "generated/prisma/client";
import { REPORT_NOTE_MAX_LENGTH } from "../moderation.constants";

/**
 * A report as the event's organizers see it, never one about themselves.
 * Deliberately without the reporter: organizers act on a report without
 * learning who filed it. Nor does it say why or by whom a report was closed:
 * some of those reasons are about the reporter or a person's account, and only
 * the platform reads them (PlatformReportListItemDto). The reporter gets
 * ReportReceiptResponseDto instead.
 */
export class ReportResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({
    format: "uuid",
    nullable: true,
    type: String,
    description: "Null once the event has been deleted; only closed reports outlive their event.",
  })
  eventId: string | null;

  @ApiProperty({ enum: ReportTargetType, enumName: "ReportTargetType" })
  targetType: ReportTargetType;

  @ApiProperty({
    format: "uuid",
    nullable: true,
    type: String,
    description: "The reported photo. Null for MEMBER reports, and once the photo has been deleted.",
  })
  photoId: string | null;

  @ApiProperty({
    format: "uuid",
    nullable: true,
    type: String,
    description:
      "The reported member, or the uploader of the reported photo. Null once that account has been deleted, " +
      "or when the photo had no uploader left.",
  })
  reportedUserId: string | null;

  @ApiProperty({ enum: ReportReason, enumName: "ReportReason" })
  reason: ReportReason;

  @ApiProperty({ type: String, nullable: true, maxLength: REPORT_NOTE_MAX_LENGTH })
  note: string | null;

  @ApiProperty({
    enum: ReportStatus,
    enumName: "ReportStatus",
    description:
      "ACTIONED: something was removed. DISMISSED: judged and left as it is. TARGET_GONE: closed without a " +
      "verdict because what was reported was deleted, or the same person reported it again for a graver reason.",
  })
  status: ReportStatus;

  @ApiProperty({
    enum: ReportQueue,
    enumName: "ReportQueue",
    description:
      "Who handles the report: ORGANIZERS, or PLATFORM once it is about an organizer, the gallery has closed, " +
      "organizers left it for 24 hours, or an organizer dismissed a severe report. Organizers can't close " +
      "PLATFORM reports (403 REPORT_ESCALATED).",
  })
  queue: ReportQueue;

  @ApiProperty({ type: Date, nullable: true })
  resolvedAt: Date | null;

  @ApiProperty()
  createdAt: Date;
}
