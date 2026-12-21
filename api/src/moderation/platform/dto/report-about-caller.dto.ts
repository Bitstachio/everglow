import { ApiProperty } from "@nestjs/swagger";
import { ReportStatus } from "generated/prisma/client";

/**
 * A report about the moderator who lists it: that it exists and whose turn it
 * is. Who filed it, the reason, the note and the evidence are not here.
 */
export class ReportAboutCallerDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ enum: ReportStatus, enumName: "ReportStatus" })
  status: ReportStatus;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: Date, nullable: true, description: "The legal removal deadline, null when it has none." })
  removalDueAt: Date | null;

  @ApiProperty({
    description:
      "True while another moderator can act on it: until then its own page, evidence and hold answer 403 " +
      "CANNOT_HANDLE_OWN_REPORT. False when nobody else can, and the caller may open it.",
  })
  waitsForAnotherModerator: boolean;
}
