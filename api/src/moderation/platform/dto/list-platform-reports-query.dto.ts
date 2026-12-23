import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { ArrayUnique, IsArray, IsEnum, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { ReportQueue, ReportReason, ReportStatus } from "generated/prisma/client";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { CursorPageQueryDto } from "src/common/pagination/cursor-page-query.dto";
import { IsReadableLine } from "src/common/validation/is-readable-text.decorator";
import { toQueryList } from "src/common/validation/to-query-list";
import { PlatformReportSort } from "../platform-report-order";

export class ListPlatformReportsQueryDto extends CursorPageQueryDto {
  @ApiPropertyOptional({
    enum: PlatformReportSort,
    enumName: "PlatformReportSort",
    default: PlatformReportSort.OLDEST,
    description:
      "OLDEST: first filed first. TIME_LEFT: child safety and intimate images first, then whatever is due soonest " +
      "(dueAt); for OPEN reports alone. RECENTLY_CLOSED: last closed first; for closed reports alone. 400 with any " +
      "other status, and for a cursor from another order.",
  })
  @IsOptional()
  @IsEnum(PlatformReportSort)
  sort?: PlatformReportSort;

  @ApiPropertyOptional({
    enum: ReportQueue,
    enumName: "ReportQueue",
    isArray: true,
    default: [ReportQueue.PLATFORM],
    description:
      "Whose queue (OR). The platform can read the organizers' queue too. aboutCaller has the caller's own from both " +
      "whatever this says: which queue one is in would tell them what it is about.",
  })
  @IsOptional()
  @Transform(toQueryList)
  @IsArray()
  @ArrayUnique()
  @IsEnum(ReportQueue, { each: true })
  queue?: ReportQueue[];

  @ApiPropertyOptional({
    enum: ReportStatus,
    enumName: "ReportStatus",
    isArray: true,
    default: [ReportStatus.OPEN],
    description: "Only reports with one of these statuses (OR).",
  })
  @IsOptional()
  @Transform(toQueryList)
  @IsArray()
  @ArrayUnique()
  @IsEnum(ReportStatus, { each: true })
  status?: ReportStatus[];

  @ApiPropertyOptional({
    enum: ReportReason,
    enumName: "ReportReason",
    isArray: true,
    description: "Only reports filed for one of these reasons (OR).",
  })
  @IsOptional()
  @Transform(toQueryList)
  @IsArray()
  @ArrayUnique()
  @IsEnum(ReportReason, { each: true })
  reason?: ReportReason[];

  @ApiPropertyOptional({ format: "uuid", description: "Only this event's reports." })
  @IsOptional()
  @IsUUID()
  eventId?: string;

  @ApiPropertyOptional({ format: "uuid", description: "Only reports this account filed." })
  @IsOptional()
  @IsUUID("loose")
  reporterId?: string;

  @ApiPropertyOptional({
    format: "uuid",
    description:
      "Only reports about this account: it was reported, or its photo, or a cover it set. Reports about an event " +
      "it organizes are not found by this; ask for them by eventId.",
  })
  @IsOptional()
  @IsUUID("loose")
  subjectUserId?: string;

  @ApiPropertyOptional({
    maxLength: STRING_LIMITS.STANDARD,
    description:
      "Only reports whose event title, as reported, contains this, whatever the case, or with exactly this id.",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() || undefined : value))
  @IsString()
  @IsReadableLine()
  @MaxLength(STRING_LIMITS.STANDARD)
  search?: string;
}
