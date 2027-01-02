import { ApiProperty } from "@nestjs/swagger";
import { PlatformRole } from "generated/prisma/client";

/** Who is signed in to the admin dashboard, and what they may do there. */
export class PlatformAccountResponseDto {
  @ApiProperty({
    format: "uuid",
    description: "Their staff id, which the audit log names. It doesn't lead to an account in the app.",
  })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({
    enum: PlatformRole,
    enumName: "PlatformRole",
    description: "An ADMIN can do everything a MODERATOR can.",
  })
  role: PlatformRole;
}
