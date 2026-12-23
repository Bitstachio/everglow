import { ApiProperty, ApiPropertyOptional, PickType } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsDate,
  IsDefined,
  IsNotEmpty,
  IsObject,
  IsString,
  MinDate,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { IsNullable } from "src/common/validation/is-nullable.decorator";
import { IsReadableLine } from "src/common/validation/is-readable-text.decorator";
import { CreateEventDto } from "src/events/dto/create-event.dto";
import { EventLossDto } from "./event-loss.dto";

/** The event's title as the page showed it when the moderator chose to change it. */
export class ShownEventTitleDto {
  @ApiProperty({ description: "`title` as the page showed it." })
  @IsString()
  title: string;
}

/** The smaller fix the platform makes to a reported event's text. Staff see its title, never its description. */
export class EditEventAsPlatformDto extends PickType(CreateEventDto, ["title"] as const) {
  @ApiProperty({ type: ShownEventTitleDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ShownEventTitleDto)
  shown: ShownEventTitleDto;
}

export class RemoveCoverQueryDto {
  @ApiProperty({ description: "`coverVersion` of the event as the page showed it." })
  @IsString()
  @IsNotEmpty()
  @IsReadableLine()
  coverVersion: string;
}

/** The review the page showed when the moderator chose to end it. */
export class ShownReviewDto {
  @ApiProperty({ type: Date, nullable: true, description: "`underReviewAt` as the page showed it." })
  @IsNullable()
  @Type(() => Date)
  @IsDate()
  // The audit log is searched from this date on, and Postgres can't read one before year 1.
  @MinDate(new Date(0))
  underReviewAt: Date | null;

  @ApiProperty({
    type: EventLossDto,
    description:
      "What the page said would be lost: `lossIfReviewEnds` to end the review, `lossIfRestored` to restore the event.",
  })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => EventLossDto)
  loss: EventLossDto;
}

/** The event as the page showed it when the moderator chose to restore it. */
export class ShownEventStateDto extends ShownReviewDto {
  @ApiProperty({ type: Date, nullable: true, description: "`suspendedAt` as the page showed it." })
  @IsNullable()
  @Type(() => Date)
  @IsDate()
  suspendedAt: Date | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: "`newestEventReportAt` as the page showed it. A report filed later isn't dismissed unseen.",
  })
  @IsNullable()
  @Type(() => Date)
  @IsDate()
  newestEventReportAt: Date | null;
}

export class LiftReviewDto {
  @ApiProperty({ type: ShownReviewDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ShownReviewDto)
  shown: ShownReviewDto;
}

export class RestoreEventDto {
  @ApiProperty({ type: ShownEventStateDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ShownEventStateDto)
  shown: ShownEventStateDto;
}

/** What the page said before a suspension. */
export class ShownBeforeSuspensionDto {
  @ApiProperty({ type: EventLossDto, description: "`lossIfSuspended` as the page showed it." })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => EventLossDto)
  loss: EventLossDto;
}

export class SuspendEventDto {
  @ApiPropertyOptional({
    type: ShownBeforeSuspensionDto,
    description:
      "Leave it out from a page that doesn't show the event, such as a report's. That page warned of nothing, so " +
      "the suspension is then refused when it would delete anything.",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => ShownBeforeSuspensionDto)
  shown?: ShownBeforeSuspensionDto;
}

/** The account as the page showed it when the moderator chose to lift its suspension. */
export class ShownAccountStateDto {
  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      "`suspendedAt` as the page showed it. Null for the id of a deleted account, which has no page: that lifts " +
      "whatever suspension it left. A date is compared for a deleted account too.",
  })
  @IsNullable()
  @Type(() => Date)
  @IsDate()
  suspendedAt: Date | null;
}

export class UnsuspendUserDto {
  @ApiProperty({ type: ShownAccountStateDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ShownAccountStateDto)
  shown: ShownAccountStateDto;
}
