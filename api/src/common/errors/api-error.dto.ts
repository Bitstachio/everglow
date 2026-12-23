import { ApiProperty, ApiPropertyOptional, getSchemaPath } from "@nestjs/swagger";
import { ResponseMetaDto } from "src/common/swagger/response-meta.dto";
import { API_ERROR_CODES, type ApiErrorCode } from "./api-error-codes";
import { LastStaffChangeDto } from "./last-staff-change.dto";

/**
 * Shared HTTP error envelope. `AllExceptionsFilter` writes this shape at
 * runtime; `@nestjs/swagger` publishes it as `#/components/schemas/ApiErrorDto`
 * via `extraModels` in `createOpenApiDocument`. Rate-limit documentation
 * references it for 429 and does not own the fields or the `code` enum.
 */
export class ApiErrorDto {
  @ApiProperty({ type: String })
  message: string;

  @ApiProperty({
    enum: API_ERROR_CODES,
    description: "Stable machine-readable error code",
  })
  code: ApiErrorCode;

  @ApiProperty({ type: () => ResponseMetaDto })
  meta: ResponseMetaDto;

  @ApiPropertyOptional({
    type: () => LastStaffChangeDto,
    nullable: true,
    description:
      "CHANGED_SINCE_SHOWN only: the moderator who changed it. Null when that can't be said for certain, because an " +
      "organizer or Everglow itself may have done it, and when it is the caller's own case.",
  })
  lastChange?: LastStaffChangeDto | null;
}

export const API_ERROR_SCHEMA_REF = getSchemaPath(ApiErrorDto);
