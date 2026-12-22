import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { ArrayUnique, IsArray, IsEnum, IsISO8601, IsOptional, IsRFC3339, IsUUID } from "class-validator";
import { AdminAuditAction } from "generated/prisma/client";
import { CursorPageQueryDto } from "src/common/pagination/cursor-page-query.dto";
import { toQueryList } from "src/common/validation/to-query-list";

export class ListAdminAuditQueryDto extends CursorPageQueryDto {
  @ApiPropertyOptional({ format: "uuid", description: "Only what this moderator or admin did." })
  @IsOptional()
  @IsUUID("loose")
  actorId?: string;

  @ApiPropertyOptional({
    enum: AdminAuditAction,
    enumName: "AdminAuditAction",
    isArray: true,
    description: "Only these actions (OR). Omit for all of them.",
  })
  @IsOptional()
  @Transform(toQueryList)
  @IsArray()
  @ArrayUnique()
  @IsEnum(AdminAuditAction, { each: true })
  action?: AdminAuditAction[];

  @ApiPropertyOptional({
    type: String,
    format: "date-time",
    description: "Inclusive lower bound on when it was done.",
  })
  @IsOptional()
  // A full date-time on a real calendar day, as in ListPhotosQueryDto.
  @IsRFC3339()
  @IsISO8601({ strict: true })
  createdAfter?: string;

  @ApiPropertyOptional({
    type: String,
    format: "date-time",
    description: "Inclusive upper bound on when it was done.",
  })
  @IsOptional()
  @IsRFC3339()
  @IsISO8601({ strict: true })
  createdBefore?: string;
}
