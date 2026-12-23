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
