import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, Min } from "class-validator";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { IsReadableLine, IsReadableText } from "src/common/validation/is-readable-text.decorator";

export class CreateEventDto {
  @ApiProperty({ maxLength: STRING_LIMITS.TITLE })
  @IsString()
  @IsNotEmpty()
  @IsReadableLine()
  @MaxLength(STRING_LIMITS.TITLE)
  title: string;

  @ApiPropertyOptional({ maxLength: STRING_LIMITS.STANDARD })
  @IsOptional()
  @IsString()
  @IsReadableText()
  @MaxLength(STRING_LIMITS.STANDARD)
  description?: string;

  @ApiProperty({
    format: "date",
    example: "2026-04-10",
    description:
      "Calendar day of the event (YYYY-MM-DD), no time of day. Any past date, or at most 12 months ahead " +
      "(newEvent.latestDate on GET /users/me/limits). The gallery opens at the start of that local day in " +
      "`timezone`, or as soon as the event is created if that day has started.",
  })
  @IsString()
  @Matches(/^(?!0000)\d{4}-\d{2}-\d{2}$/, { message: "date must be YYYY-MM-DD" })
  date: string;

  @ApiProperty({
    maxLength: STRING_LIMITS.TIMEZONE,
    example: "America/Toronto",
    description:
      "IANA time zone for the event's calendar days (from the host's device). Used to open and close the gallery.",
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(STRING_LIMITS.TIMEZONE)
  timezone: string;

  @ApiPropertyOptional({
    minimum: 1,
    description:
      "How many days the gallery stays open once it opens: one of newEvent.galleryWindowOptions on " +
      "GET /users/me/limits. Day 1 is the open day. Defaults to two weeks when offered, otherwise the longest.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  galleryWindowDays?: number;

  @ApiPropertyOptional({
    format: "uuid",
    description:
      "Names this create request, so it is safe to send again when the answer was lost. Make a new UUID for each " +
      "event and repeat it only with the same details: the answer is then the event already created. " +
      "409 EVENT_REQUEST_KEY_USED when the details differ, or when that event was deleted or the caller left it.",
  })
  @IsOptional()
  @IsUUID()
  requestKey?: string;
}
