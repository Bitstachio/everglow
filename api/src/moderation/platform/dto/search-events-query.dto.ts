import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsEnum, IsOptional, IsString, MaxLength } from "class-validator";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { CursorPageQueryDto } from "src/common/pagination/cursor-page-query.dto";
import { IsReadableLine } from "src/common/validation/is-readable-text.decorator";
import { EVENT_STATUSES, type EventStatus } from "src/events/events.constants";
import { GALLERY_STATES, type GalleryState } from "src/plans/plans.constants";

export class SearchEventsQueryDto extends CursorPageQueryDto {
  @ApiPropertyOptional({
    maxLength: STRING_LIMITS.TITLE,
    description: "Part of a title, in any case, or a whole event id. Omit to list every event.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(STRING_LIMITS.TITLE)
  @IsReadableLine()
  q?: string;

  @ApiPropertyOptional({
    enum: EVENT_STATUSES,
    enumName: "EventStatus",
    description: "Only events with this moderation status. Combines with galleryState. Omit for every status.",
  })
  @IsOptional()
  @IsEnum(EVENT_STATUSES)
  status?: EventStatus;

  @ApiPropertyOptional({
    enum: GALLERY_STATES,
    enumName: "GalleryState",
    description: "Only events whose gallery is in this state. Omit for every state.",
  })
  @IsOptional()
  @IsEnum(GALLERY_STATES)
  galleryState?: GalleryState;
}
