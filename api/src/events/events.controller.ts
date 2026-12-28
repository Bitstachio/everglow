import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Event } from "generated/prisma/client";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { ApiException } from "src/common/errors/api.exception";
import { RateLimit } from "src/common/rate-limit/rate-limit.decorator";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import { ConfirmImageUploadDto } from "src/images/dto/confirm-image-upload.dto";
import { CreateImageUploadDto } from "src/images/dto/create-image-upload.dto";
import { ImageUploadResponseDto } from "src/images/dto/image-upload-response.dto";
import { CreateEventDto } from "./dto/create-event.dto";
import { EventBanListResponseDto } from "./dto/event-ban-list-response.dto";
import { EventParticipantResponseDto } from "./dto/event-participant-response.dto";
import { EventResponseDto } from "./dto/event-response.dto";
import { InvitePreviewResponseDto } from "./dto/invite-preview-response.dto";
import { JoinEventDto } from "./dto/join-event.dto";
import { LeaveEventQueryDto } from "./dto/leave-event-query.dto";
import { RemoveParticipantQueryDto } from "./dto/remove-participant-query.dto";
import { UpdateEventDto } from "./dto/update-event.dto";
import { UpdateParticipantAccessDto } from "./dto/update-participant-access.dto";
import { EventCoverService } from "./event-cover.service";
import { extractInvitationToken, INVITE_ACCESS_LEVELS, type EventInviteAccessLevel } from "./events.invitation";
import { EventsService } from "./events.service";
import { EventMapper } from "./mappers/event.mapper";
import { EventPlanService } from "src/plans/event-plan.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";

@ApiTags("events")
@ApiBearerAuth("access-token")
@Controller("events")
@UseGuards(JwtAuthGuard)
@ApiUnauthorizedResponse({ description: "Missing or invalid access token" })
export class EventsController {
  constructor(
    private readonly eventsService: EventsService,
    private readonly eventCoverService: EventCoverService,
    private readonly eventPlanService: EventPlanService,
    private readonly photoVisibilityService: PhotoVisibilityService,
  ) {}

  @Post()
  @ApiOperation({ summary: "Create an event" })
  @ApiWrappedResponse(EventResponseDto, "Created event", 201)
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateEventDto): Promise<EventResponseDto> {
    return this.toResponseDto(await this.eventsService.create(user.id, dto), user.id);
  }

  @Get()
  @ApiOperation({ summary: "List events for the current user" })
  @ApiWrappedResponse(EventResponseDto, "Events the user can read", 200)
  async findAll(@CurrentUser() user: AuthenticatedUser): Promise<EventResponseDto[]> {
    return this.toResponseDtos(await this.eventsService.findAllForUser(user.id), user.id);
  }

  @Post("join")
  @RateLimit("sensitive")
  @ApiOperation({ summary: "Join an event via invitation URL" })
  @ApiWrappedResponse(EventResponseDto, "Joined event", 201)
  async join(@CurrentUser() user: AuthenticatedUser, @Body() dto: JoinEventDto): Promise<EventResponseDto> {
    const invitationToken = extractInvitationToken(dto.invitationUrl);
    return this.toResponseDto(await this.eventsService.joinByInvitationUrl(user.id, invitationToken), user.id);
  }

  @Get("invites/:token/preview")
  @RateLimit("sensitive")
  @ApiOperation({
    summary: "Preview the event an invite leads to, before joining",
    description:
      "Whether the caller can join with this invite now, and if not, why: `state` is JOINABLE or the code " +
      "POST /events/join would refuse with. No cover or photos. An unknown token, a reset one, and an " +
      "organizer's block on the caller are the same 404. Rate limited like join, so tokens can't be probed.",
  })
  @ApiParam({ name: "token", description: "The invite token: the code in an invitation link" })
  @ApiWrappedResponse(InvitePreviewResponseDto, "The event the invite leads to, and whether the caller can join")
  async previewInvite(
    @CurrentUser() user: AuthenticatedUser,
    @Param("token") token: string,
  ): Promise<InvitePreviewResponseDto> {
    return EventMapper.toInvitePreviewResponseDto(await this.eventsService.previewInvite(user.id, token));
  }

  @Get(":eventId")
  @ApiOperation({ summary: "Get an event by ID" })
  @ApiWrappedResponse(EventResponseDto, "Event details")
  async findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
  ): Promise<EventResponseDto> {
    return this.toResponseDto(await this.eventsService.findOne(eventId, user.id), user.id);
  }

  @Patch(":eventId")
  @ApiOperation({ summary: "Update an event" })
  @ApiWrappedResponse(EventResponseDto, "Updated event")
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Body() dto: UpdateEventDto,
  ): Promise<EventResponseDto> {
    return this.toResponseDto(await this.eventsService.update(eventId, user.id, dto), user.id);
  }

  @Post(":eventId/deactivate")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Deactivate an event",
    description:
      "Organizers only. Uploads, joins and invite links stop now, and the event stops counting toward its " +
      "creator's active events. The photos can be seen and saved until the end of the next day in the event's " +
      "timezone, or until the gallery's own close time if that is sooner. The other members get the notification " +
      "that the gallery closes, unless they had it already or the event is under review. With a " +
      "photoCount of 0, while upcoming or while suspended, the gallery closes at once. It can't be undone. An " +
      "event that was deactivated before or has closed is returned unchanged.",
  })
  @ApiWrappedResponse(EventResponseDto, "The event, with when its gallery closes")
  async deactivate(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
  ): Promise<EventResponseDto> {
    return this.toResponseDto(await this.eventsService.deactivate(eventId, user.id), user.id);
  }

  @Delete(":eventId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Delete an event",
    description:
      "Organizers only, and only once the event's gallery has closed, or once it was deactivated and no photo is " +
      "left in it, uploads in progress included. Otherwise 403 EVENT_STILL_ACTIVE. Moderation has to finish " +
      "first: 403 EVENT_UNDER_REVIEW while the event is under review, and 403 EVENT_HAS_OPEN_REPORTS while any " +
      "report about it, its photos or its members is open. A suspended event, closed or not, is the platform's: 403 EVENT_SUSPENDED.",
  })
  @ApiNoContentResponse({ description: "Event deleted (empty data envelope at runtime)" })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
  ): Promise<void> {
    return this.eventsService.delete(eventId, user.id);
  }

  @Post(":eventId/leave")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Leave an event",
    description: "You can rejoin through the invitation link. Choose whether your photos in the event stay or go.",
  })
  @ApiNoContentResponse({ description: "Caller left the event (empty data envelope at runtime)" })
  async leave(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Query() query: LeaveEventQueryDto,
  ): Promise<void> {
    return this.eventsService.leaveEvent(eventId, user.id, query.photos);
  }

  @Get(":eventId/participants")
  @ApiOperation({ summary: "List event participants" })
  @ApiWrappedResponse(EventParticipantResponseDto, "Event participants")
  async getParticipants(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
  ): Promise<EventParticipantResponseDto[]> {
    return EventMapper.toParticipantResponseDtoList(await this.eventsService.getEventParticipants(eventId, user.id));
  }

  @Put(":eventId/participants/:targetUserId/access")
  @ApiOperation({ summary: "Update a member access level" })
  @ApiWrappedResponse(EventParticipantResponseDto, "Updated member")
  async updateParticipantAccess(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Param("targetUserId", ParseUUIDPipe) targetUserId: string,
    @Body() dto: UpdateParticipantAccessDto,
  ): Promise<EventParticipantResponseDto> {
    return EventMapper.toParticipantResponseDto(
      await this.eventsService.updateUserAccessLevel(eventId, user.id, targetUserId, dto.accessLevel),
    );
  }

  @Delete(":eventId/participants/:targetUserId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Remove a member from an event",
    description: "Organizers only. Also bans them from rejoining through the invitation link until the ban is lifted.",
  })
  @ApiNoContentResponse({ description: "Member removed (empty data envelope at runtime)" })
  async removeParticipant(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Param("targetUserId", ParseUUIDPipe) targetUserId: string,
    @Query() query: RemoveParticipantQueryDto,
  ): Promise<void> {
    return this.eventsService.removeUserFromEvent(eventId, user.id, targetUserId, query.photos);
  }

  @Get(":eventId/bans")
  @ApiOperation({ summary: "List members banned from rejoining (organizers only)" })
  @ApiWrappedResponse(EventBanListResponseDto, "Banned members, newest first")
  async listBans(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
  ): Promise<EventBanListResponseDto> {
    return EventMapper.toBanListResponseDto(await this.eventsService.listBans(eventId, user.id));
  }

  @Delete(":eventId/bans/:userId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit("sensitive")
  @ApiOperation({
    summary: "Lift a ban (organizers only)",
    description: "Idempotent. The person is not re-added; they can rejoin through the invitation link.",
  })
  @ApiNoContentResponse({ description: "Ban lifted, or there was none (empty data envelope at runtime)" })
  async liftBan(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Param("userId", ParseUUIDPipe) userId: string,
  ): Promise<void> {
    return this.eventsService.liftBan(eventId, user.id, userId);
  }

  @Post(":eventId/regenerate-url")
  @RateLimit("sensitive")
  @ApiOperation({
    summary: "Regenerate the participant invitation URL",
    description:
      "Rotates the Participant invite only. Prefer POST /events/:eventId/invites/:accessLevel/regenerate to rotate a specific role.",
  })
  @ApiWrappedResponse(EventResponseDto, "Event with new participant invitation URL", 201)
  async regenerateInvitationUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
  ): Promise<EventResponseDto> {
    return this.toResponseDto(await this.eventsService.regenerateInvitationUrl(eventId, user.id), user.id);
  }

  @Post(":eventId/invites/:accessLevel/regenerate")
  @RateLimit("sensitive")
  @ApiOperation({
    summary: "Regenerate an invitation URL for one access level",
    description:
      "Organizers only. Other roles' invite links stay valid. Only PARTICIPANT and VIEWER have links; " +
      "someone becomes an organizer only when an organizer promotes them.",
  })
  @ApiParam({ name: "accessLevel", enum: INVITE_ACCESS_LEVELS, enumName: "InviteAccessLevel" })
  @ApiWrappedResponse(EventResponseDto, "Event with the rotated invite", 201)
  async regenerateInvite(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Param("accessLevel", new ParseEnumPipe(INVITE_ACCESS_LEVELS)) accessLevel: EventInviteAccessLevel,
  ): Promise<EventResponseDto> {
    return this.toResponseDto(await this.eventsService.regenerateInvite(eventId, user.id, accessLevel), user.id);
  }

  @Post(":eventId/cover/upload-url")
  @RateLimit("uploads")
  @ApiOperation({
    summary: "Mint a presigned upload URL for the event cover image",
    description:
      "PUT the file to uploadUrl with the declared Content-Type and `If-None-Match: *`. The URL writes its key once: " +
      "a later PUT gets 412 from storage, which means the file already landed.",
  })
  @ApiWrappedResponse(ImageUploadResponseDto, "Upload id with a presigned S3 PUT URL", 201)
  async createCoverUploadUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Body() dto: CreateImageUploadDto,
  ): Promise<ImageUploadResponseDto> {
    return this.eventCoverService.createUpload(eventId, user.id, dto);
  }

  @Put(":eventId/cover")
  @ApiOperation({ summary: "Confirm an uploaded cover image and set it on the event" })
  @ApiWrappedResponse(EventResponseDto, "Event with the new cover")
  async confirmCoverUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Body() dto: ConfirmImageUploadDto,
  ): Promise<EventResponseDto> {
    return this.toResponseDto(await this.eventCoverService.confirmUpload(eventId, user.id, dto.uploadId), user.id);
  }

  @Delete(":eventId/cover")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Remove the event cover image" })
  @ApiNoContentResponse({ description: "Cover removed (empty data envelope at runtime)" })
  async removeCover(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
  ): Promise<void> {
    return this.eventCoverService.remove(eventId, user.id);
  }

  private async toResponseDto(event: Event, viewerId: string): Promise<EventResponseDto> {
    const [response] = await this.toResponseDtos([event], viewerId);
    if (!response) throw new ApiException("NOT_A_MEMBER", { eventId: event.id });
    return response;
  }

  /**
   * The events as this member sees them, in the order given. Everything else
   * is read once for the whole list, so fifty events take as many queries as
   * one.
   */
  private async toResponseDtos(loaded: Event[], viewerId: string): Promise<EventResponseDto[]> {
    const loadedIds = loaded.map((event) => event.id);
    const [accessLevels, usage] = await Promise.all([
      this.eventsService.accessLevelsForCaller(loadedIds, viewerId),
      this.eventPlanService.usageFor(loadedIds),
    ]);
    // An event the caller left since it was loaded is no longer theirs to see.
    const events = loaded.filter((event) => accessLevels.has(event.id));

    const [coverUrls, limits, photoCounts, invites] = await Promise.all([
      this.eventCoverService.getCoverUrls(events, viewerId),
      this.eventPlanService.limitsForEvents(events),
      this.photoVisibilityService.countVisibleTo(
        viewerId,
        events.map((event) => ({
          ...event,
          eventAccesses: [{ accessLevel: accessLevels.get(event.id)! }],
          _count: { eventAccesses: usage.get(event.id)!.members },
        })),
      ),
      this.eventsService.invitesForOrganizer(events, accessLevels),
    ]);
    return events.map((event) =>
      EventMapper.toResponseDto(
        event,
        coverUrls.get(event.id) ?? null,
        limits.get(event.id)!,
        usage.get(event.id)!,
        photoCounts.get(event.id) ?? 0,
        accessLevels.get(event.id)!,
        invites.get(event.id) ?? [],
      ),
    );
  }
}
