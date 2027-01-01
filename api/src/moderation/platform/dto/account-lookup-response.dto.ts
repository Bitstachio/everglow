import { ApiProperty } from "@nestjs/swagger";
import { AccessLevel } from "generated/prisma/client";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { EVENT_STATUSES, type EventStatus } from "src/events/events.constants";
import { GALLERY_STATES, type GalleryState } from "src/plans/plans.constants";

/** What the platform sees of an account wherever it is looked up: never its email address or its sign-in id. */
export class AccountSummaryDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ type: String, nullable: true, description: "Null until the account is onboarded." })
  name: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    maxLength: STRING_LIMITS.USERNAME,
    description: "Null until the account is onboarded.",
  })
  username: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: Date, nullable: true, description: "When the platform suspended it; null when it isn't." })
  suspendedAt: Date | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: "When its deletion started; null when it isn't being deleted. The account is gone once it finishes.",
  })
  deletionStartedAt: Date | null;

  @ApiProperty({ description: "Events the account is in, in any role, closed ones included." })
  eventCount: number;
}

/** An account in the platform's list. */
export class AccountListItemDto extends AccountSummaryDto {
  @ApiProperty({
    description:
      "Reports about the account, its photos or an event cover it set, in either queue, OPEN and closed, without " +
      "those about the caller. On the caller's own account, every report GET /admin/reports lists under aboutCaller.",
  })
  reportsReceivedCount: number;
}

export class AccountListResponseDto {
  @ApiProperty({ type: [AccountListItemDto] })
  items: AccountListItemDto[];

  @ApiProperty({ type: String, nullable: true, description: "Opaque cursor for the next page; null on the last." })
  nextCursor: string | null;
}

/** An event the account is in. */
export class AccountEventDto {
  @ApiProperty({ format: "uuid" })
  eventId: string;

  @ApiProperty({ maxLength: STRING_LIMITS.TITLE })
  title: string;

  @ApiProperty({ enum: EVENT_STATUSES, enumName: "EventStatus" })
  status: EventStatus;

  @ApiProperty({ enum: GALLERY_STATES, enumName: "GalleryState" })
  galleryState: GalleryState;

  @ApiProperty({ enum: AccessLevel, enumName: "AccessLevel", description: "The account's role in the event." })
  accessLevel: AccessLevel;

  @ApiProperty()
  joinedAt: Date;
}

export class AccountEventListResponseDto {
  @ApiProperty({ type: [AccountEventDto] })
  items: AccountEventDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: "Opaque cursor for the next page (GET /admin/users/:userId/events); null on the last.",
  })
  nextCursor: string | null;
}

/** An event the account was removed from and can't join again. */
export class AccountEventBanDto {
  @ApiProperty({ format: "uuid" })
  eventId: string;

  @ApiProperty({ maxLength: STRING_LIMITS.TITLE })
  title: string;

  @ApiProperty()
  bannedAt: Date;
}

export class ReportCountsDto {
  @ApiProperty({ description: "All of them, the ones closed without a verdict included." })
  total: number;

  @ApiProperty()
  open: number;

  @ApiProperty({ description: "Closed as ACTIONED." })
  upheld: number;

  @ApiProperty()
  dismissed: number;
}

/** One account, with what it takes to judge it in context. */
export class AccountDetailResponseDto extends AccountSummaryDto {
  @ApiProperty({
    type: Date,
    nullable: true,
    description: "When it accepted the terms of use; null when it signed up before that was recorded.",
  })
  termsAcceptedAt: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Changes when the profile picture does, and null without one. It says nothing of the image, nor whether others " +
      "see it. Send it back to look at the picture or to remove it.",
  })
  pictureVersion: string | null;

  @ApiProperty({
    type: ReportCountsDto,
    description:
      "Reports about the account, its photos or an event cover it set, in either queue, without those about the " +
      "caller. On the caller's own account, every report GET /admin/reports lists under aboutCaller.",
  })
  reportsReceived: ReportCountsDto;

  @ApiProperty({
    type: ReportCountsDto,
    description:
      "Reports the account filed, without those about the caller: who filed a report about a moderator is not " +
      "theirs to know.",
  })
  reportsFiled: ReportCountsDto;

  @ApiProperty({ description: "People the account blocked, without the caller: nobody is told who blocked them." })
  blocksMade: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: "People who blocked the account. Null on the caller's own account.",
  })
  blocksReceived: number | null;

  @ApiProperty({ description: "Events the account is banned from." })
  eventBanCount: number;

  @ApiProperty({ type: [AccountEventBanDto], description: "The latest 50 of those bans, newest first." })
  eventBans: AccountEventBanDto[];

  @ApiProperty({ type: AccountEventListResponseDto, description: "The first page of its events, last joined first." })
  events: AccountEventListResponseDto;
}
