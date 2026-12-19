import { ApiProperty } from "@nestjs/swagger";
import { ReportEscalation, ReportHoldReason, ReportStatus } from "generated/prisma/client";
import { ReportResponseDto } from "../../dto/report-response.dto";

/** What the report's snapshot recorded (docs/moderation.md §7). Never the object's key or a URL. */
export class ReportEvidenceSummaryDto {
  @ApiProperty({ description: "Whether the reported object was copied to evidence before it was deleted." })
  quarantined: boolean;

  @ApiProperty({ type: String, nullable: true, description: "Hex SHA-256 of the evidence copy." })
  sha256: string | null;

  @ApiProperty({ type: String, nullable: true })
  contentType: string | null;

  @ApiProperty({ type: Number, nullable: true })
  sizeBytes: number | null;

  @ApiProperty({
    format: "uuid",
    type: String,
    nullable: true,
    description: "The reported member, the photo's uploader, or who set the cover, as at filing.",
  })
  subjectUserId: string | null;

  @ApiProperty({ type: String, nullable: true, description: "Their username as at filing." })
  subjectUsername: string | null;
}

/**
 * A report on the platform's queue page: everything organizers see, plus who
 * filed it and why it is here. The authority reference is left to the
 * report's own page (PlatformReportResponseDto).
 */
export class PlatformReportListItemDto extends ReportResponseDto {
  @ApiProperty({ format: "uuid", type: String, nullable: true, description: "Null once that account is deleted." })
  reporterId: string | null;

  @ApiProperty({ enum: ReportEscalation, enumName: "ReportEscalation", isArray: true })
  escalationReasons: ReportEscalation[];

  @ApiProperty({ type: Date, nullable: true, description: "When it reached the platform's queue." })
  escalatedAt: Date | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: "The legal removal deadline: 48 hours from filing for an intimate image, null otherwise.",
  })
  removalDueAt: Date | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: "When it was reported to NCMEC or the police. It is held at least a year from then.",
  })
  authorityReportedAt: Date | null;

  @ApiProperty({ type: Date, nullable: true, description: "The retention purge skips the report until then." })
  holdUntil: Date | null;

  @ApiProperty({ enum: ReportHoldReason, enumName: "ReportHoldReason", nullable: true })
  holdReason: ReportHoldReason | null;

  @ApiProperty({ type: ReportEvidenceSummaryDto, nullable: true })
  evidence: ReportEvidenceSummaryDto | null;
}

/** A single report as the platform sees it: the queue page's fields plus the authority reference. */
export class PlatformReportResponseDto extends PlatformReportListItemDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: "CyberTipline or police reference. Only on the single report, never on the queue pages.",
  })
  authorityReference: string | null;
}

/**
 * A report about the moderator who lists it: that it exists and whose turn it
 * is. Who filed it, the reason, the note and the evidence are not here.
 */
export class ReportAboutCallerDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ enum: ReportStatus, enumName: "ReportStatus" })
  status: ReportStatus;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: Date, nullable: true, description: "The legal removal deadline, null when it has none." })
  removalDueAt: Date | null;

  @ApiProperty({
    description:
      "True while another moderator can act on it: until then its own page, evidence and hold answer 403 " +
      "CANNOT_HANDLE_OWN_REPORT. False when nobody else can, and the caller may open it.",
  })
  waitsForAnotherModerator: boolean;
}

export class PlatformReportListResponseDto {
  @ApiProperty({ type: [PlatformReportListItemDto] })
  items: PlatformReportListItemDto[];

  @ApiProperty({
    type: [ReportAboutCallerDto],
    description:
      "The page's reports about the caller, their photo, a cover they set or an event they organize, oldest first. " +
      "They are left out of items, and count towards the limit.",
  })
  aboutCaller: ReportAboutCallerDto[];

  @ApiProperty({ type: String, nullable: true, description: "Opaque cursor for the next page; null on the last." })
  nextCursor: string | null;
}
