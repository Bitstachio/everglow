import { ApiProperty } from "@nestjs/swagger";

/** An account or a staff member an entry names. The entry holds the id alone; the names are looked up as they are now. */
export class AdminAuditAccountDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Null once the account is deleted or being deleted, or when it was never onboarded. Staff keep theirs, also " +
      "when they can't come in any more.",
  })
  name: string | null;

  @ApiProperty({ type: String, nullable: true, description: "Null when the name is, and for staff, who have none." })
  username: string | null;
}
