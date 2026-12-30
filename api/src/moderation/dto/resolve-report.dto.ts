import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsDate, IsIn, IsObject, IsOptional, ValidateIf, ValidateNested } from "class-validator";
import { MEMBER_PHOTOS, type MemberPhotos } from "src/events/event-membership";
import { REPORT_RESOLUTION_ACTIONS, type ReportResolutionAction } from "../moderation.constants";

const ACTIONS = Object.values(REPORT_RESOLUTION_ACTIONS);
const PHOTOS = Object.values(MEMBER_PHOTOS);

/** What an organizer and the platform send alike. Each adds what their own screen showed. */
export class ReportVerdictDto {
  @ApiProperty({
    enum: ACTIONS,
    enumName: "ReportResolutionAction",
    description:
      "REMOVE_PHOTO: delete the reported photo. REMOVE_MEMBER: remove the reported member from the event and ban " +
      "them from rejoining through the invitation link, deleting the reported photo too when the report is about " +
      "one. DISMISS: nothing was wrong; hidden content returns. Every action closes all OPEN reports on the same target.",
  })
  @IsIn(ACTIONS)
  action: ReportResolutionAction;

  @ApiPropertyOptional({
    enum: PHOTOS,
    enumName: "MemberPhotos",
    default: MEMBER_PHOTOS.KEEP,
    description:
      "REMOVE_MEMBER only (400 with any other action): what happens to the other photos the member uploaded to " +
      "this event. KEEP (default): they stay. DELETE: they are all deleted, and their open reports " +
      "are closed, except the child-safety ones; nothing of theirs is deleted once the gallery has closed. 403 " +
      "EVENT_UNDER_REVIEW for DELETE during a review.",
  })
  @IsOptional()
  @IsIn(PHOTOS)
  photos?: MemberPhotos;
}

/** The reports the organizer's screen showed before a dismissal. */
export class ShownReportsDto {
  @ApiProperty({
    description:
      "The newest `createdAt` of the reports the screen showed on this photo or member, whichever queue they are in.",
  })
  @Type(() => Date)
  @IsDate()
  newestTargetReportAt: Date;
}

export class ResolveReportDto extends ReportVerdictDto {
  // Not required: an app from before this field doesn't send it.
  @ApiPropertyOptional({
    type: ShownReportsDto,
    description:
      "With DISMISS: refuses it when it would close a report filed since, which the organizer hasn't seen (409 " +
      "CHANGED_SINCE_SHOWN). Without it, such a report is closed too. The other actions don't read it.",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => ShownReportsDto)
  shown?: ShownReportsDto;
}
