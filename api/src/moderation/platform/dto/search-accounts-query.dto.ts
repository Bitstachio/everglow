import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsEnum, IsOptional, IsString, MaxLength } from "class-validator";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { CursorPageQueryDto } from "src/common/pagination/cursor-page-query.dto";
import { IsReadableLine } from "src/common/validation/is-readable-text.decorator";

/** What the platform can filter accounts by. One that is suspended and being deleted is in both lists. */
export const ACCOUNT_STATUSES = {
  /** Neither of the others. */
  ACTIVE: "ACTIVE",
  SUSPENDED: "SUSPENDED",
  DELETING: "DELETING",
} as const;

export type AccountStatus = (typeof ACCOUNT_STATUSES)[keyof typeof ACCOUNT_STATUSES];

export class SearchAccountsQueryDto extends CursorPageQueryDto {
  @ApiPropertyOptional({
    maxLength: STRING_LIMITS.STRICT,
    description: "Part of a username, with or without the @, or a whole account id. Omit to list every account.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(STRING_LIMITS.STRICT)
  @IsReadableLine()
  q?: string;

  @ApiPropertyOptional({
    enum: ACCOUNT_STATUSES,
    enumName: "AccountStatus",
    description:
      "SUSPENDED: suspended by the platform. DELETING: its deletion has started and hasn't finished. ACTIVE: neither. " +
      "An account that is both is in both lists. Omit for every account.",
  })
  @IsOptional()
  @IsEnum(ACCOUNT_STATUSES)
  status?: AccountStatus;
}
