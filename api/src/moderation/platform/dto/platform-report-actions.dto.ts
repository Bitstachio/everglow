import { ApiProperty, ApiPropertyOptional, OmitType } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsDate,
  IsDefined,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinDate,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { ReportHoldReason, ReportStatus } from "generated/prisma/client";
import { IsNullable } from "src/common/validation/is-nullable.decorator";
import { IsReadableLine } from "src/common/validation/is-readable-text.decorator";
import { ReportVerdictDto } from "../../dto/resolve-report.dto";
import {
  PLATFORM_RESOLUTION_ACTIONS,
  REPORT_RESOLUTION_ACTIONS,
  type PlatformResolutionAction,
} from "../../moderation.constants";
import { EventLossDto } from "./event-loss.dto";

const ACTIONS = Object.values(PLATFORM_RESOLUTION_ACTIONS);

/** What the page warned of before a dismissal. */
export class ShownBeforeDismissalDto {
  @ApiProperty({
    type: EventLossDto,
    nullable: true,
    description: "`lossIfDismissed` as the page showed it, null included.",
  })
  @IsNullable()
  @IsObject()
  @ValidateNested()
  @Type(() => EventLossDto)
  loss: EventLossDto | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: "`newestTargetReportAt` as the page showed it, null included.",
  })
  @IsNullable()
  @Type(() => Date)
  @IsDate()
  newestTargetReportAt: Date | null;
}

/**
 * The organizer verdicts, given by the platform: on any report in either
 * queue, and on a report whose photo is already gone, where REMOVE_PHOTO
 * upholds it. A report about the event itself takes no removal but an
 * intimate-image one's; suspending or deleting the event are their own
 * endpoints, and UPHOLD then closes a report about it that they left open.
 */
export class ResolvePlatformReportDto extends OmitType(ReportVerdictDto, ["action"]) {
  @ApiProperty({
    enum: ACTIONS,
    enumName: "PlatformReportResolutionAction",
    description:
      "REMOVE_PHOTO: delete the reported photo, or the profile picture that a report about a member keeps. REMOVE_MEMBER: remove the reported member from the event and ban " +
      "them from rejoining through the invitation link, deleting the reported photo too when the report is about " +
      "one. DISMISS: nothing was wrong; hidden content returns. UPHOLD: a report about a member or an event was " +
      "right, and the account or event has been dealt with already; for child-safety reports and those about a " +
      "moderator only, closes this report alone and removes nothing.",
  })
  @IsIn(ACTIONS)
  action: PlatformResolutionAction;

  @ApiPropertyOptional({
    type: ShownBeforeDismissalDto,
    description:
      "Required with DISMISS, which is refused when it would now delete more, or close a report filed since. Leave it " +
      "out with the other actions.",
  })
  @ValidateIf(
    ({ action }: ResolvePlatformReportDto, value) =>
      action === REPORT_RESOLUTION_ACTIONS.DISMISS || value !== undefined,
  )
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ShownBeforeDismissalDto)
  shown?: ShownBeforeDismissalDto;
}

/** The hold the page showed, with what else the decision depends on. */
export class ShownHoldDto {
  @ApiProperty({ enum: ReportStatus, enumName: "ReportStatus", description: "`status` as the page showed it." })
  @IsEnum(ReportStatus)
  status: ReportStatus;

  @ApiProperty({ type: Date, nullable: true, description: "`holdUntil` as the page showed it." })
  @IsNullable()
  @Type(() => Date)
  @IsDate()
  holdUntil: Date | null;

  @ApiProperty({
    enum: ReportHoldReason,
    enumName: "ReportHoldReason",
    nullable: true,
    description: "`holdReason` as the page showed it.",
  })
  @IsNullable()
  @IsEnum(ReportHoldReason)
  holdReason: ReportHoldReason | null;

  @ApiProperty({ type: Date, nullable: true, description: "`authorityReportedAt` as the page showed it." })
  @IsNullable()
  @Type(() => Date)
  @IsDate()
  authorityReportedAt: Date | null;
}

export class SetReportHoldDto {
  @ApiProperty({
    description:
      "The retention purge keeps the report and its evidence until then. In the future, at most 3 years away " +
      "(400 otherwise). A report sent to the authorities stays held at least a year from the submission.",
  })
  @Type(() => Date)
  @IsDate()
  until: Date;

  @ApiProperty({ enum: ReportHoldReason, enumName: "ReportHoldReason" })
  @IsEnum(ReportHoldReason)
  reason: ReportHoldReason;

  @ApiProperty({
    type: ShownHoldDto,
    description: "What the page showed. A hold that is there now can be made shorter on purpose by sending it.",
  })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ShownHoldDto)
  shown: ShownHoldDto;
}

/**
 * What the page showed when the moderator chose to release the hold. Query
 * parameters, since a DELETE has no body everywhere on the way. What is left
 * out was shown as empty. Without a hold there is nothing to release, but the
 * discard of a removed intimate image's copy runs again (api/docs/alerting.md).
 */
export class ReleaseReportHoldQueryDto {
  @ApiProperty({
    enum: ReportStatus,
    enumName: "ReportStatus",
    description: "`status` as the page showed it. A closed intimate-image report loses its copy with the hold.",
  })
  @IsEnum(ReportStatus)
  status: ReportStatus;

  @ApiPropertyOptional({ description: "`holdUntil` as the page showed it. Leave it out when it was null." })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  holdUntil?: Date;

  @ApiPropertyOptional({
    enum: ReportHoldReason,
    enumName: "ReportHoldReason",
    description: "`holdReason` as the page showed it. Leave it out when it was null.",
  })
  @IsOptional()
  @IsEnum(ReportHoldReason)
  holdReason?: ReportHoldReason;

  @ApiPropertyOptional({ description: "`authorityReportedAt` as the page showed it. Leave it out when it was null." })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  authorityReportedAt?: Date;
}

/** The authority report the page showed: both null when there was none. */
export class ShownAuthorityReportDto {
  @ApiProperty({ type: String, nullable: true, description: "`authorityReference` as the page showed it." })
  @IsNullable()
  @IsString()
  authorityReference: string | null;

  @ApiProperty({ type: Date, nullable: true, description: "`authorityReportedAt` as the page showed it." })
  @IsNullable()
  @Type(() => Date)
  @IsDate()
  authorityReportedAt: Date | null;
}

/** Before Everglow existed, so a date this old is a mistake. */
const EARLIEST_SUBMISSION = new Date("2020-01-01T00:00:00.000Z");

export class RecordAuthorityReportDto {
  @ApiProperty({ description: "The CyberTipline report number, or the police file number.", maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @IsReadableLine()
  @MaxLength(100)
  reference: string;

  @ApiPropertyOptional({
    description: "When it was submitted. Defaults to now; the report is held for a year from then.",
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  @MinDate(EARLIEST_SUBMISSION)
  submittedAt?: Date;

  @ApiProperty({
    type: ShownAuthorityReportDto,
    description: "What the page showed. Send the report that is recorded now to replace it on purpose.",
  })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ShownAuthorityReportDto)
  shown: ShownAuthorityReportDto;
}
