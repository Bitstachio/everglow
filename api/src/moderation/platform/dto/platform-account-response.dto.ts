import { ApiProperty } from "@nestjs/swagger";
import { PlatformRole } from "generated/prisma/client";

/** Who is signed in to the admin dashboard, and what they may do there. */
export class PlatformAccountResponseDto {
  @ApiProperty({ format: "uuid", description: "Their Everglow account, the id the audit log names." })
  id: string;

  @ApiProperty({ type: String, nullable: true, description: "Null until the account is onboarded in the app." })
  name: string | null;

  @ApiProperty({ type: String, nullable: true, description: "Null until the account is onboarded in the app." })
  username: string | null;

  @ApiProperty({
    enum: PlatformRole,
    enumName: "PlatformRole",
    description: "An ADMIN can do everything a MODERATOR can.",
  })
  role: PlatformRole;
}
