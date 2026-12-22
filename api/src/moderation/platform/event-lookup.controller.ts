import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiForbiddenResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { DashboardOnly } from "src/auth/dashboard-only.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import { EventListResponseDto } from "./dto/event-lookup-response.dto";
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
}
