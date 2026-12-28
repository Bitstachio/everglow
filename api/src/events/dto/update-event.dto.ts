import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min, ValidateIf } from "class-validator";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { IsReadableLine, IsReadableText } from "src/common/validation/is-readable-text.decorator";

/**
 * Skips a field's checks only when the field is left out. Unlike IsOptional,
 * null still runs them and fails, so a field every event has can change but
 * can't be removed.
 */
const IsOmittable = () => ValidateIf((_object, value) => value !== undefined);

/**
 * The date, timezone and gallery length are the event's schedule: they can
 * change only while the event is upcoming (docs/event-quotas.md). Sending the
 * current value is not a change, so a form that sends every field still works.
 */
export class UpdateEventDto {
  @ApiPropertyOptional({ maxLength: STRING_LIMITS.TITLE })
  @IsOmittable()
  @IsString()
  @IsNotEmpty()
  @IsReadableLine()
  @MaxLength(STRING_LIMITS.TITLE)
  title?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: STRING_LIMITS.STANDARD,
    description: "A new description, or null to remove it.",
  })
  @IsOptional()
  @IsString()
  @IsReadableText()
  @MaxLength(STRING_LIMITS.STANDARD)
  description?: string | null;

  @ApiPropertyOptional({
    format: "date",
    example: "2026-04-10",
    description:
      "A new calendar day (YYYY-MM-DD). Only while the event is upcoming, otherwise EVENT_SCHEDULE_LOCKED. " +
      "The gallery then opens on that local day in the event's timezone, or right away if it has started.",
  })
  @IsOptional()
  @IsString()
  @Matches(/^(?!0000)\d{4}-\d{2}-\d{2}$/, { message: "date must be YYYY-MM-DD" })
  date?: string;

  @ApiPropertyOptional({
    maxLength: STRING_LIMITS.TIMEZONE,
    example: "America/Toronto",
    description:
      "A new IANA time zone. Only while the event is upcoming, otherwise EVENT_SCHEDULE_LOCKED. " +
      "Omit to keep the stored zone when only the date or length changes.",
  })
  @IsOmittable()
  @IsString()
  @MaxLength(STRING_LIMITS.TIMEZONE)
  timezone?: string;

  @ApiPropertyOptional({
    minimum: 1,
    description:
      "A new gallery length, one of the event's galleryWindowOptions. Only while the event is upcoming, " +
      "otherwise EVENT_SCHEDULE_LOCKED.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  galleryWindowDays?: number;
}
