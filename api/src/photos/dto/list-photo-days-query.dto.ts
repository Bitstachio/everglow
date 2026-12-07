import { ApiPropertyOptional, PickType } from "@nestjs/swagger";
import { IsOptional, IsString, IsTimeZone, MaxLength } from "class-validator";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { ListPhotosQueryDto } from "./list-photos-query.dto";

/** The photo list's uploader filter, and the zone whose calendar days the photos are counted in. */
export class ListPhotoDaysQueryDto extends PickType(ListPhotosQueryDto, ["addedById"] as const) {
  // Validation and parsing come from the list's addedById; only the description differs.
  @ApiPropertyOptional({
    type: String,
    format: "uuid",
    isArray: true,
    description:
      "Only the days of photos these people added (OR), with the same rules as addedById on the photo list. " +
      "Blocked uploaders, or ids with no photos the caller can see, give no days. Omit for everyone.",
  })
  declare addedById?: string[];

  @ApiPropertyOptional({
    maxLength: STRING_LIMITS.TIMEZONE,
    example: "America/Toronto",
    description:
      "IANA time zone whose calendar days the photos are counted in. Defaults to the event's `timezone`. Send " +
      "the zone the client builds createdAfter / createdBefore in, so a day here is the same day there.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(STRING_LIMITS.TIMEZONE)
  @IsTimeZone()
  timeZone?: string;
}
