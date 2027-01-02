import { ApiProperty } from "@nestjs/swagger";
import { ReportActorRole, ReportClosedReason, ReportEscalation, ReportHoldReason } from "generated/prisma/client";
import { ReportResponseDto } from "../../dto/report-response.dto";
import { ReportAboutCallerDto } from "./report-about-caller.dto";
import { EventLossDto } from "./event-loss.dto";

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
 * filed it, why it is here and how it closed. The authority reference is left to the
 * report's own page (PlatformReportResponseDto).
 */
export class PlatformReportListItemDto extends ReportResponseDto {
  @ApiProperty({ format: "uuid", type: String, nullable: true, description: "Null once that account is deleted." })
  reporterId: string | null;

  @ApiProperty({ description: "The event's title when the report was filed." })
  eventTitle: string;

  @ApiProperty({
    enum: ReportClosedReason,
    enumName: "ReportClosedReason",
    nullable: true,
    description:
      "Why the report closed. Null while OPEN, and on reports closed before it was recorded. REPLACED: the same " +
      "person reported the same thing again for a graver reason.",
  })
  closedReason: ReportClosedReason | null;

  @ApiProperty({
    enum: ReportActorRole,
    enumName: "ReportActorRole",
    nullable: true,
    description:
      "In which capacity it was closed: ORGANIZER, PLATFORM, SUBJECT (the person it is about, e.g. deleting " +
      "their own photo) or SYSTEM. Null while OPEN, and on reports closed before it was recorded.",
  })
  closedByRole: ReportActorRole | null;

  @ApiProperty({
    format: "uuid",
    nullable: true,
    type: String,
    description:
      "Who closed the report, in the role closedByRole says: for PLATFORM the staff member, whose id GET /admin/me " +
      "gives, for the others their account. Null while OPEN, when nobody acted (SYSTEM), and once that account has " +
      "been deleted.",
  })
  resolvedById: string | null;

  @ApiProperty({
    enum: ReportEscalation,
    enumName: "ReportEscalation",
    isArray: true,
    description:
      "Why the platform was told about it. TARGET_IS_MODERATOR: a decision that closed the others left this one " +
      "open, because it is about a moderator and needs a verdict of its own.",
  })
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
    description:
      "When the time to act runs out: removalDueAt when there is one, otherwise 24 hours after it reached the " +
      "platform's queue. In the organizers' queue, 24 hours after filing, when it moves to the platform's. Null " +
      "once closed.",
  })
  dueAt: Date | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      "When it was reported to NCMEC or the police. It is held at least a year from then. Null when that isn't on " +
      "record, which no verdict requires: after upholding a child-safety report, ask whether it has to be.",
  })
  authorityReportedAt: Date | null;

  @ApiProperty({ type: Date, nullable: true, description: "The retention purge skips the report until then." })
  holdUntil: Date | null;

  @ApiProperty({ enum: ReportHoldReason, enumName: "ReportHoldReason", nullable: true })
  holdReason: ReportHoldReason | null;

  @ApiProperty({ type: ReportEvidenceSummaryDto, nullable: true })
  evidence: ReportEvidenceSummaryDto | null;
}

/** A single report as the platform sees it: the queue page's fields plus the authority reference and what a dismissal deletes. */
export class PlatformReportResponseDto extends PlatformReportListItemDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: "CyberTipline or police reference. Only on the single report, never on the queue pages.",
  })
  authorityReference: string | null;

  @ApiProperty({
    type: EventLossDto,
    nullable: true,
    description:
      "What DISMISS would cause to be deleted for good: photos that only this report or the review it keeps up still " +
      "holds, within the hour once the gallery has closed, and an event nobody is in with all of its photos, within " +
      "a day. Warn before a DISMISS when it isn't nothing, and send it back with it. As of now: a report filed " +
      "meanwhile changes it. The other verdicts delete what they name. Null once closed, and on a report about the " +
      "caller or about an event that is their own case.",
  })
  lossIfDismissed: EventLossDto | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      "When the newest of the reports that DISMISS would close was filed: this one, or another on the same photo or " +
      "member, or on the member's same profile picture in another event. Send it back with a DISMISS. Null once closed, and on a report about the caller.",
  })
  newestTargetReportAt: Date | null;

  // For a dashboard that is still open or running from before lossIfDismissed. Remove it once none reads it.
  @ApiProperty({ type: "integer", nullable: true, deprecated: true, description: "Use lossIfDismissed.photos." })
  photosDeletedIfDismissed: number | null;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      "Whether the event has a cover now other than the reported picture. It may have replaced that one, or be the " +
      "first cover of an event that had none. Removing the reported picture leaves it, so it needs a look of its own. " +
      "Null when the report isn't about the event itself, when the event is gone or what was reported is no longer " +
      "known, and on a report about the caller.",
  })
  eventHasAnotherCover: boolean | null;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      "Whether the reported member has a profile picture now other than the one the report keeps. Removing the " +
      "reported picture leaves it, so it needs a look of its own. Null when the report isn't about a member or keeps " +
      "no picture, when the account is gone, and on a report about the caller.",
  })
  memberHasAnotherPicture: boolean | null;
}

export class PlatformReportListResponseDto {
  @ApiProperty({ type: [PlatformReportListItemDto] })
  items: PlatformReportListItemDto[];

  @ApiProperty({
    type: [ReportAboutCallerDto],
    description:
      "The reports about the caller, their photo, a cover they set or an event they organize, oldest first. They are " +
      "never in items. Filled on the first page only, at most 100, and empty when reason, reporterId, " +
      "subjectUserId or search is used: finding one that way would tell the caller what it says.",
  })
  aboutCaller: ReportAboutCallerDto[];

  @ApiProperty({ type: String, nullable: true, description: "Opaque cursor for the next page; null on the last." })
  nextCursor: string | null;
}
