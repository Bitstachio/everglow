import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { ArrayMaxSize, ArrayUnique, IsArray, IsISO8601, IsOptional, IsRFC3339, IsUUID } from "class-validator";
import { CursorPageQueryDto } from "src/common/pagination/cursor-page-query.dto";

/** Query string may send one value or many; class-transformer keeps a single string otherwise. */
const toOptionalStringArray = ({ value }: { value: unknown }): string[] | undefined => {
  if (value == null || value === "") return undefined;
  const list = (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === "string" && item.length > 0,
  );
  return list.length > 0 ? list : undefined;
};

/** How many uploaders one list request may ask for. */
const MAX_FILTER_VALUES = 100;

export class ListPhotosQueryDto extends CursorPageQueryDto {
  @ApiPropertyOptional({
    type: String,
    format: "uuid",
    isArray: true,
    description:
      "Only photos these people added (OR). Same visibility, order and paging as the full list. Works for " +
      "former members whose photos were kept. Blocked uploaders, or ids with no photos the caller can see, " +
      "yield an empty page. Omit for everyone.",
  })
  @IsOptional()
  @Transform(toOptionalStringArray)
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(MAX_FILTER_VALUES)
  // "loose" accepts the same ids ParseUUIDPipe accepts on path parameters.
  @IsUUID("loose", { each: true })
  addedById?: string[];

  @ApiPropertyOptional({
    type: String,
    format: "date-time",
    description:
      "Inclusive lower bound on Photo.createdAt (when the photo was uploaded to Everglow, not camera " +
      "capture time). Clients usually send the start of the first selected calendar day.",
  })
  @IsOptional()
  // A full date-time (no week, ordinal or date-only forms) on a real calendar
  // day: new Date() parses anything that passes, and 2026-02-30 does not.
  @IsRFC3339()
  @IsISO8601({ strict: true })
  createdAfter?: string;

  @ApiPropertyOptional({
    type: String,
    format: "date-time",
    description:
      "Inclusive upper bound on Photo.createdAt (upload time). Clients usually send the end of the last " +
      "selected calendar day.",
  })
  @IsOptional()
  @IsRFC3339()
  @IsISO8601({ strict: true })
  createdBefore?: string;
}
