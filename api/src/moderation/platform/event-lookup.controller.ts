import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { DashboardOnly } from "src/auth/dashboard-only.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { CursorPageQueryDto } from "src/common/pagination/cursor-page-query.dto";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import {
  EventDetailResponseDto,
  EventListResponseDto,
  EventMemberListResponseDto,
} from "./dto/event-lookup-response.dto";
import { SearchEventsQueryDto } from "./dto/search-events-query.dto";
import { EventLookupService } from "./event-lookup.service";
import { PlatformModeratorGuard } from "./platform-moderator.guard";

/** Finding an event to judge it in context (docs/moderation.md §8). Changes nothing. */
@ApiTags("admin")
@ApiBearerAuth("access-token")
@Controller("admin/events")
@DashboardOnly()
@UseGuards(JwtAuthGuard, PlatformModeratorGuard)
@ApiUnauthorizedResponse({ description: "Missing or invalid access token" })
@ApiForbiddenResponse({
  description:
    "PLATFORM_MODERATOR_ONLY: the caller is not a platform moderator. TOKEN_NOT_FOR_ROUTE: the token is the phone " +
    "app's, where only the dashboard's are accepted.",
})
export class EventLookupController {
  constructor(private readonly eventLookupService: EventLookupService) {}

  @Get()
  @ApiOperation({
    summary: "Find events by title or id (platform moderators)",
    description:
      "Newest first, with how full each one is. Every request is logged with the moderator's id (event.listed), " +
      "without the search text.",
  })
  @ApiWrappedResponse(EventListResponseDto, "Events, newest first")
  async search(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SearchEventsQueryDto,
  ): Promise<EventListResponseDto> {
    return this.eventLookupService.search(user.id, query);
  }

  @Get(":eventId")
  @ApiOperation({
    summary: "Get an event in context (platform moderators)",
    description:
      "Its schedule, how full it is, its open reports by queue, its organizers and its members. No photos, cover, " +
      "description or invite links. Every request is logged with the moderator's id (event.viewed).",
  })
  @ApiWrappedResponse(EventDetailResponseDto, "The event")
  @ApiNotFoundResponse({ description: "No event with this id, or it has been deleted" })
  async open(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
  ): Promise<EventDetailResponseDto> {
    return this.eventLookupService.open(user.id, eventId);
  }

  @Get(":eventId/members")
  @ApiOperation({
    summary: "List an event's members (platform moderators)",
    description:
      "In every role, first joined first. The event itself comes with the first page. Every request is logged with " +
      "the moderator's id (event.members.listed).",
  })
  @ApiWrappedResponse(EventMemberListResponseDto, "Members, first joined first")
  @ApiNotFoundResponse({ description: "No event with this id, or it has been deleted" })
  async listMembers(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Query() query: CursorPageQueryDto,
  ): Promise<EventMemberListResponseDto> {
    return this.eventLookupService.listMembers(user.id, eventId, query);
  }
}
