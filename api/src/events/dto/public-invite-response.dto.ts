import { ApiProperty } from "@nestjs/swagger";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { GALLERY_STATES, type GalleryState } from "src/plans/plans.constants";

/**
 * What the invite web page shows someone who isn't signed in. Anyone with the
 * link can read it, so it stays this small: no cover or photos, no ids, no
 * member count, nothing about who else is in the event.
 */
export class PublicInviteResponseDto {
  @ApiProperty({ maxLength: 100 })
  title: string;

  @ApiProperty({ nullable: true, type: String, maxLength: STRING_LIMITS.STANDARD })
  description: string | null;

  @ApiProperty({
    format: "date",
    example: "2026-04-10",
    description: "Calendar day of the event (YYYY-MM-DD), no time of day.",
  })
  date: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: "The host's display name; null when no organizer is left or their profile is gone.",
  })
  hostName: string | null;

  @ApiProperty({
    enum: GALLERY_STATES,
    enumName: "GalleryState",
    description: "CLOSED means nobody can join any more: its gallery closed, or an organizer ended the event.",
  })
  galleryState: GalleryState;
}
