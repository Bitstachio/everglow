import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  AdminAuditAction,
  ReportClosedReason,
  ReportHoldReason,
  ReportReason,
  ReportTargetType,
} from "generated/prisma/client";
import { AdminAuditAccountDto } from "./admin-audit-account.dto";

export class AdminAuditReportDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({
    enum: ReportReason,
    enumName: "ReportReason",
    nullable: true,
    description: "Null once the report has been purged.",
  })
  reason: ReportReason | null;

  @ApiProperty({
    enum: ReportTargetType,
    enumName: "ReportTargetType",
    nullable: true,
    description: "Null once the report has been purged.",
  })
  targetType: ReportTargetType | null;
}

export class AdminAuditEventDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Its title now or, once it is deleted, its title when the entry's report was filed. Null when neither is left.",
  })
  title: string | null;
}

/** What belongs to the action. Each action has its own fields, and the others are left out. */
export class AdminAuditDetailsDto {
  @ApiPropertyOptional({ description: "How many reports the action closed." })
  closedReports?: number;

  @ApiPropertyOptional({ description: "How many photos it deleted." })
  deletedPhotos?: number;

  @ApiPropertyOptional({ description: "ACCOUNT_SUSPENDED: events suspended with it, left with nobody to run them." })
  suspendedEvents?: number;

  @ApiPropertyOptional({
    type: String,
    format: "date-time",
    nullable: true,
    description:
      "EVENT_RESTORED: the gallery's new closing date, when it got back the days it lost. Null when the date didn't " +
      "change.",
  })
  galleryClosesAt?: string | null;

  @ApiPropertyOptional({
    enum: ReportClosedReason,
    enumName: "ReportClosedReason",
    description: "REPORT_UPHELD: what had been done about the member or the event.",
  })
  closedReason?: ReportClosedReason;

  @ApiPropertyOptional({
    description: "REPORT_UPHELD: whether a report to NCMEC or the police was on record when it was upheld.",
  })
  authorityReported?: boolean;

  @ApiPropertyOptional({ description: "A verdict: whether it ended the event's review too." })
  reviewLifted?: boolean;

  @ApiPropertyOptional({
    type: String,
    format: "date-time",
    nullable: true,
    description: "What the hold became. Null when the action left none.",
  })
  holdUntil?: string | null;

  @ApiPropertyOptional({ enum: ReportHoldReason, enumName: "ReportHoldReason" })
  holdReason?: ReportHoldReason;

  @ApiPropertyOptional({
    type: String,
    format: "date-time",
    description: "REPORT_AUTHORITY_REPORTED: when it was sent to NCMEC or the police.",
  })
  authorityReportedAt?: string;

  @ApiPropertyOptional({
    description:
      "REPORT_AUTHORITY_REPORTED: whether it replaced another report number. Neither number is kept here, and entries " +
      "from before this was recorded leave it out.",
  })
  referenceReplaced?: boolean;

  @ApiPropertyOptional({ description: "EVENT_EDITED: whether the title was changed." })
  titleChanged?: boolean;

  @ApiPropertyOptional({
    description: "EVENT_EDITED: whether the description was changed. Only in entries from when staff could.",
  })
  descriptionChanged?: boolean;

  @ApiPropertyOptional({
    description: "EVENT_COVER_REMOVED: which cover it was, as `coverVersion` had it. It doesn't lead to the image.",
  })
  coverVersion?: string;

  @ApiPropertyOptional({
    description:
      "ACCOUNT_PICTURE_VIEWED and ACCOUNT_PICTURE_REMOVED: which picture it was, as `pictureVersion` had it. It " +
      "doesn't lead to the image.",
  })
  pictureVersion?: string;
}

/** One thing a moderator or admin did. */
export class AdminAuditEntryResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ type: Date, description: "When it was done." })
  createdAt: Date;

  @ApiProperty({ enum: AdminAuditAction, enumName: "AdminAuditAction" })
  action: AdminAuditAction;

  @ApiProperty({ type: AdminAuditAccountDto, description: "Who did it." })
  actor: AdminAuditAccountDto;

  @ApiProperty({ type: AdminAuditReportDto, nullable: true, description: "The report it was done to." })
  report: AdminAuditReportDto | null;

  @ApiProperty({ type: AdminAuditEventDto, nullable: true, description: "The event, or the report's event." })
  event: AdminAuditEventDto | null;

  @ApiProperty({ type: AdminAuditAccountDto, nullable: true, description: "The account it was done to." })
  account: AdminAuditAccountDto | null;

  @ApiProperty({
    description:
      "Whether it was the moderator's own case. Only in older entries: nobody decides their own case any more.",
  })
  ownCase: boolean;

  @ApiProperty({ type: AdminAuditDetailsDto, nullable: true })
  details: AdminAuditDetailsDto | null;
}

export class AdminAuditListResponseDto {
  @ApiProperty({ type: [AdminAuditEntryResponseDto] })
  items: AdminAuditEntryResponseDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: "Pass it as `cursor` for the next page. Null on the last.",
  })
  nextCursor: string | null;
}
