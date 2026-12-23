import { ApiProperty, ApiPropertyOptional, PickType } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsDate,
  IsDefined,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { IsNullable } from "src/common/validation/is-nullable.decorator";
import { UpdateEventDto } from "src/events/dto/update-event.dto";
import { EventLossDto } from "./event-loss.dto";

/** The event's text as the page showed it when the moderator chose to change it. */
export class ShownEventTextDto {
  @ApiPropertyOptional({ description: "`title` as the page showed it." })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  title?: string;

  @ApiPropertyOptional({ type: String, nullable: true, description: "`description` as the page showed it." })
  @IsOptional()
  @IsString()
  description?: string | null;
}

/** The smaller fixes the platform makes to a reported event: its title, or its description (null removes it). */
export class EditEventAsPlatformDto extends PickType(UpdateEventDto, ["title", "description"] as const) {
  @ApiProperty({
    type: ShownEventTextDto,
    description: "Each field that is changed, as the page showed it. 400 when one is missing.",
  })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ShownEventTextDto)
  shown: ShownEventTextDto;
}

export class RemoveCoverQueryDto {
  @ApiProperty({ description: "`coverVersion` of the event as the page showed it." })
  @IsString()
  @IsNotEmpty()
  coverVersion: string;
}

/** The review the page showed when the moderator chose to end it. */
export class ShownReviewDto {
  @ApiProperty({ type: Date, nullable: true, description: "`underReviewAt` as the page showed it." })
  @IsNullable()
  @Type(() => Date)
  @IsDate()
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
    description: "`suspendedAt` as the page showed it. Null for a deleted account, which has no page.",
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
