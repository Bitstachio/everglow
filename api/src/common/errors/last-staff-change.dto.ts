import { ApiProperty } from "@nestjs/swagger";
import { AdminAuditAccountDto } from "src/moderation/platform/dto/admin-audit-account.dto";

/** Who got there first, on a 409 CHANGED_SINCE_SHOWN. */
export class LastStaffChangeDto {
  @ApiProperty({ type: Date, description: "When they changed it." })
  at: Date;

  @ApiProperty({ type: AdminAuditAccountDto })
  by: AdminAuditAccountDto;

  @ApiProperty({ description: "Whether it was the caller, in another tab for example." })
  byCaller: boolean;
}
