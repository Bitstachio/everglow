import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, Matches } from "class-validator";
import { METRICS_DEFAULT_DAYS, METRICS_MAX_DAYS } from "../metrics-range";

const DAY_PATTERN = /^20\d{2}-\d{2}-\d{2}$/;

/** Which days the numbers are about. */
export class MetricsRangeQueryDto {
  @ApiPropertyOptional({
    type: String,
    format: "date",
    example: "2026-11-21",
    description: `First day, in Toronto. Defaults to ${METRICS_DEFAULT_DAYS} days up to \`to\`; at most ${METRICS_MAX_DAYS} days.`,
  })
  @IsOptional()
  @Matches(DAY_PATTERN, { message: "from must be YYYY-MM-DD" })
  from?: string;

  @ApiPropertyOptional({
    type: String,
    format: "date",
    example: "2026-12-20",
    description: "Last day, included. Yesterday in Toronto at the latest, which is the default: today isn't over.",
  })
  @IsOptional()
  @Matches(DAY_PATTERN, { message: "to must be YYYY-MM-DD" })
  to?: string;
}
