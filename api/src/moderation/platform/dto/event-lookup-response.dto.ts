import { ApiProperty } from "@nestjs/swagger";
import { AccessLevel, EventPlan } from "generated/prisma/client";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { EVENT_STATUSES, type EventStatus } from "src/events/events.constants";
import { EventLimitsResponseDto, EventUsageResponseDto } from "src/plans/dto/event-limits-response.dto";
import { GALLERY_STATES, type GalleryState } from "src/plans/plans.constants";
import { EventLossDto } from "./event-loss.dto";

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

  @ApiProperty({
    description:
      "OPEN reports about the event, its photos or its members, in either queue, without those about the caller.",
  })
  openReportCount: number;
}

export class EventListResponseDto {
  @ApiProperty({ type: [EventListItemDto] })
  items: EventListItemDto[];

  @ApiProperty({ type: String, nullable: true, description: "Opaque cursor for the next page; null on the last." })
  nextCursor: string | null;
}

/** A member of an event, whatever became of the account since: the app's roster leaves out one being deleted. */
export class EventMemberDto extends EventPersonDto {
  @ApiProperty({ enum: AccessLevel, enumName: "AccessLevel", description: "Their role in the event." })
  accessLevel: AccessLevel;

  @ApiProperty()
  joinedAt: Date;

  @ApiProperty({ type: Date, nullable: true, description: "When the platform suspended the account." })
  suspendedAt: Date | null;

  @ApiProperty({ type: Date, nullable: true, description: "When the account's deletion started." })
  deletionStartedAt: Date | null;
}

export class EventMemberListResponseDto {
  @ApiProperty({ type: [EventMemberDto] })
  items: EventMemberDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: "Opaque cursor for the next page (GET /admin/events/:eventId/members); null on the last.",
  })
  nextCursor: string | null;
}

/** OPEN reports about the event, its photos or its members, by who handles them. */
export class EventOpenReportsDto {
  @ApiProperty({ description: "In the queue of the event's organizers." })
  organizers: number;

  @ApiProperty({ description: "In the platform's queue." })
  platform: number;
}

/** One event, with what it takes to judge it in context. */
export class EventDetailResponseDto extends EventSummaryDto {
  @ApiProperty({ format: "date", example: "2026-04-10", description: "Calendar day of the event (YYYY-MM-DD)." })
  date: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: "How many days the gallery stays open, as the host picked. Null on a plan that never closes.",
  })
  galleryWindowDays: number | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      "When the hourly job closed the gallery and removed the photos no open report needs. galleryState is CLOSED " +
      "from galleryClosesAt on, before the job gets there.",
  })
  galleryClosedAt: Date | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      "For a suspended event: when its gallery closes if it is restored now. Later than galleryClosesAt when the " +
      "suspension cost the gallery days, which a restore gives back; one that closed meanwhile then opens again. The " +
      "same as galleryClosesAt when it cost none: the gallery hasn't opened yet, had closed before the suspension, or " +
      "was closed early by an organizer. Null when the event isn't suspended, or its gallery never closes.",
  })
  galleryClosesAtOnceRestored: Date | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: "When an organizer ended the event early; null otherwise. Its photos can stay until galleryClosesAt.",
  })
  deactivatedAt: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Changes when the cover does, and null without one. It says nothing of the image. Send it back to remove the cover.",
  })
  coverVersion: string | null;

  @ApiProperty({
    type: EventLossDto,
    nullable: true,
    description:
      "What restoring it now would delete for good soon after. Counts the days a restore gives its gallery back, and " +
      "the photos an open report keeps. Send it back with the restore. Null while the event is the caller's own case, " +
      "which they can't decide.",
  })
  lossIfRestored: EventLossDto | null;

  @ApiProperty({
    type: EventLossDto,
    nullable: true,
    description:
      "What ending its review now would delete for good soon after. Send it back when you end the review. Null when " +
      "lossIfRestored is.",
  })
  lossIfReviewEnds: EventLossDto | null;

  @ApiProperty({
    type: EventLossDto,
    nullable: true,
    description:
      "What suspending it now would delete for good soon after. A suspension keeps the photos of an event with " +
      "members, but it closes the reports about the event, which may be all that keeps one nobody is in. Send it " +
      "back with the suspension. Null when lossIfRestored is.",
  })
  lossIfSuspended: EventLossDto | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      "When the newest of the open reports that a restore would dismiss was filed, null without one. They are the " +
      "ones about the event itself that don't need a verdict of their own. Send it back with the restore. Null as " +
      "well when lossIfRestored is.",
  })
  newestEventReportAt: Date | null;

  @ApiProperty({
    type: EventOpenReportsDto,
    description:
      "Without those about the caller, whose queue would tell them what they are about. GET /admin/reports lists them.",
  })
  openReports: EventOpenReportsDto;

  @ApiProperty({
    type: [EventMemberDto],
    description: "The 50 longest-standing organizers, longest first. They are among the members too.",
  })
  organizers: EventMemberDto[];

  @ApiProperty({
    type: EventMemberListResponseDto,
    description: "The first page of its members in every role, first joined first. usage.members has their number.",
  })
  members: EventMemberListResponseDto;
}
