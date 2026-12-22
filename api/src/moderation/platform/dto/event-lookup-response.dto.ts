import { ApiProperty } from "@nestjs/swagger";
import { EventPlan } from "generated/prisma/client";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { EVENT_STATUSES, type EventStatus } from "src/events/events.constants";
import { EventLimitsResponseDto, EventUsageResponseDto } from "src/plans/dto/event-limits-response.dto";
import { GALLERY_STATES, type GalleryState } from "src/plans/plans.constants";

/** Whom the platform sees behind a user id. */
export class EventPersonDto {
  @ApiProperty({ format: "uuid" })
  userId: string;

  @ApiProperty({ type: String, nullable: true })
  name: string | null;

  @ApiProperty({ type: String, nullable: true, maxLength: STRING_LIMITS.USERNAME })
  username: string | null;
}

/** What the platform sees of an event wherever it is looked up: never its photos, cover or invite links. */
export class EventSummaryDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ maxLength: STRING_LIMITS.TITLE })
  title: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({
    enum: EVENT_STATUSES,
    enumName: "EventStatus",
    description: "The moderation status. SUSPENDED also when the event is under review as well.",
  })
  status: EventStatus;

  @ApiProperty({ type: Date, nullable: true, description: "When it went under review; null when it isn't." })
  underReviewAt: Date | null;

  @ApiProperty({ type: Date, nullable: true, description: "When the platform suspended it; null when it isn't." })
  suspendedAt: Date | null;

  @ApiProperty({ enum: GALLERY_STATES, enumName: "GalleryState" })
  galleryState: GalleryState;

  @ApiProperty()
  galleryOpensAt: Date;

  @ApiProperty({ type: Date, nullable: true, description: "Null on a plan that never closes." })
  galleryClosesAt: Date | null;

  @ApiProperty({
    maxLength: STRING_LIMITS.TIMEZONE,
    example: "America/Toronto",
    description: "IANA time zone the event's days are in.",
  })
  timezone: string;

  @ApiProperty({ enum: EventPlan, enumName: "EventPlan" })
  plan: EventPlan;

  @ApiProperty({ type: EventLimitsResponseDto })
  limits: EventLimitsResponseDto;

  @ApiProperty({ type: EventUsageResponseDto })
  usage: EventUsageResponseDto;
}

/** An event in the platform's list. */
export class EventListItemDto extends EventSummaryDto {
  @ApiProperty({
    type: EventPersonDto,
    nullable: true,
    description: "Its longest-standing organizer; null when nobody organizes it.",
  })
  organizer: EventPersonDto | null;

  @ApiProperty({ description: "OPEN reports about the event, its photos or its members, in either queue." })
  openReportCount: number;
}

export class EventListResponseDto {
  @ApiProperty({ type: [EventListItemDto] })
  items: EventListItemDto[];

  @ApiProperty({ type: String, nullable: true, description: "Opaque cursor for the next page; null on the last." })
  nextCursor: string | null;
}
