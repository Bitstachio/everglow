import { ApiProperty } from "@nestjs/swagger";
import { AccessLevel, EventPlan } from "generated/prisma/client";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { EventLimitsResponseDto, EventUsageResponseDto } from "src/plans/dto/event-limits-response.dto";
import { GALLERY_STATES, type GalleryState } from "src/plans/plans.constants";
import { EVENT_STATUSES, type EventStatus } from "../events.constants";
import { EventInviteResponseDto } from "./event-invite-response.dto";

export class EventResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ maxLength: 100 })
  title: string;

  @ApiProperty({ nullable: true, type: String })
  description: string | null;

  @ApiProperty({
    format: "date",
    example: "2026-04-10",
    description: "Calendar day of the event (YYYY-MM-DD), no time of day.",
  })
  date: string;

  @ApiProperty({
    maxLength: 64,
    example: "America/Toronto",
    description: "IANA time zone for the event's calendar days; used to open and close the gallery.",
  })
  timezone: string;

  @ApiProperty({
    format: "uuid",
    nullable: true,
    type: String,
    description: "Who created the event; null once that account has been deleted. Not a permission: see accessLevel.",
  })
  creatorId: string | null;

  @ApiProperty({
    enum: AccessLevel,
    enumName: "AccessLevel",
    description: "The caller's role on this event. Present on every event response the caller can read.",
  })
  accessLevel: AccessLevel;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "Participant invitation link; null for viewers, so upload-capable invite tokens are not leaked, and once the gallery is closed, since the event can't be joined. Prefer `invites` when present; kept for older clients that expect a single URL.",
  })
  invitationUrl: string | null;

  @ApiProperty({
    type: [EventInviteResponseDto],
    description:
      "Per-role invitation links. Populated for organizers; empty for other members so invite tokens are not leaked.",
  })
  invites: EventInviteResponseDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    maxLength: STRING_LIMITS.LONG,
    description:
      "Short-lived presigned URL of the event cover image; null when none is set, " +
      "or while it is hidden from the caller after a report of the event",
  })
  coverUrl: string | null;

  @ApiProperty({
    enum: EVENT_STATUSES,
    enumName: "EventStatus",
    description:
      "UNDER_REVIEW once enough members have reported the event itself: members keep access, " +
      "but no one can join and no photos can be added until the platform finishes its review. " +
      "SUSPENDED once the platform suspended it for breaking the terms: its photos, cover and description are " +
      "hidden, and nothing about it can change (403 EVENT_SUSPENDED) until the platform restores it.",
  })
  status: EventStatus;

  @ApiProperty({
    enum: EventPlan,
    enumName: "EventPlan",
    description: "The plan the event is on. Its limits are in `limits`, which can include storage added to this event.",
  })
  plan: EventPlan;

  @ApiProperty({
    enum: GALLERY_STATES,
    enumName: "GalleryState",
    description:
      "UPCOMING until galleryOpensAt: people can join, nobody can add photos, and the date and gallery length " +
      "can still change. OPEN while photos can be added and downloaded; only downloaded once deactivatedAt is " +
      "set. CLOSED once galleryClosesAt has passed: the photos are removed and the event itself stays. Separate from status, which is the " +
      "moderation state.",
  })
  galleryState: GalleryState;

  @ApiProperty({
    description:
      "When the gallery opens: start of the event's local calendar day in `timezone`, or when the event was " +
      "created (or, while upcoming, rescheduled) if that day had started.",
  })
  galleryOpensAt: Date;

  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      "When the gallery closes: end of the last local day of the window (open day is day 1). Later than the window " +
      "says when the event was suspended and restored: the days it lost are added, and a gallery that had closed " +
      "meanwhile is open again. Earlier when an organizer deactivated it: the end of the day after. Null on a plan that never closes.",
  })
  galleryClosesAt: Date | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: "How many days the gallery stays open, as the host picked. Null on a plan that never closes.",
  })
  galleryWindowDays: number | null;

  @ApiProperty({
    type: [Number],
    description:
      "The gallery lengths, in days, the event's plan offers, shortest first: what galleryWindowDays can be " +
      "changed to while the event is upcoming.",
  })
  galleryWindowOptions: number[];

  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      "When an organizer deactivated the event; null otherwise. From then on nobody can add photos or join, and " +
      "galleryClosesAt says until when its photos stay.",
  })
  deactivatedAt: Date | null;

  @ApiProperty({ type: EventLimitsResponseDto })
  limits: EventLimitsResponseDto;

  @ApiProperty({ type: EventUsageResponseDto })
  usage: EventUsageResponseDto;

  @ApiProperty({
    minimum: 0,
    example: 148,
    description:
      "Photos in the gallery that the caller can see: what GET /events/:eventId/photos lists, without reported, " +
      "hidden or blocked photos. 0 once the gallery has closed or the event is suspended.",
  })
  photoCount: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
