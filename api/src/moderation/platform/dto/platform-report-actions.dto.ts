import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsDate, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength, MinDate } from "class-validator";
import { ReportHoldReason } from "generated/prisma/client";
import { IsReadableLine } from "src/common/validation/is-readable-text.decorator";
import { ResolveReportDto } from "../../dto/resolve-report.dto";

/**
 * The organizer verdicts, given by the platform: on any report in either
 * queue, and on a report whose photo is already gone, where REMOVE_PHOTO
 * upholds it. A report about the event itself takes DISMISS only; suspending
 * or deleting the event are their own endpoints.
 */
export class ResolvePlatformReportDto extends ResolveReportDto {}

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
}
