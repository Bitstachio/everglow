import { Controller, Get, Header, Param } from "@nestjs/common";
import { ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import { RateLimit } from "src/common/rate-limit/rate-limit.decorator";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import { PublicInviteResponseDto } from "./dto/public-invite-response.dto";
import { EventsService } from "./events.service";
import { EventMapper } from "./mappers/event.mapper";

/**
 * The invite web page's only call, for people who don't have the app. Its own
 * controller, because everything in `EventsController` requires a signed-in user.
 */
@ApiTags("events")
@Controller("events/invites")
export class PublicInvitesController {
  constructor(private readonly eventsService: EventsService) {}

  @Get(":token/public")
  // `lookup`, not `sensitive`: with no user it counts by address, and a venue's guests share one.
  @RateLimit("lookup")
  // A reset invite must stop showing the event at once.
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "What an invite leads to, for someone who isn't signed in",
    description:
      "Public: no access token. Anyone with the link gets the event's title, description, date and host name; " +
      "no cover or photos. An unknown token, a reset one, and an event that is suspended or under review are " +
      "the same 404.",
  })
  @ApiParam({ name: "token", description: "The invite token: the last path segment of an invitation link" })
  @ApiWrappedResponse(PublicInviteResponseDto, "The event the invite leads to")
  async findOne(@Param("token") token: string): Promise<PublicInviteResponseDto> {
    return EventMapper.toPublicInviteResponseDto(await this.eventsService.findPublicInvite(token));
  }
}
