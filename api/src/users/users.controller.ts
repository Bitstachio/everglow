import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { AccountDeletionPhotoPolicy } from "generated/prisma/client";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { ConfirmImageUploadDto } from "src/images/dto/confirm-image-upload.dto";
import { CreateImageUploadDto } from "src/images/dto/create-image-upload.dto";
import { ImageUploadResponseDto } from "src/images/dto/image-upload-response.dto";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RateLimit } from "../common/rate-limit/rate-limit.decorator";
import { ApiWrappedResponse } from "../common/swagger/api-wrapped-response.decorator";
import { CredentialsService } from "./credentials.service";
import { CreateUserDetailsDto } from "./dto/create-user-details.dto";
import { AccountDeletionPreviewQueryDto } from "./dto/account-deletion-preview-query.dto";
import { AccountDeletionPreviewResponseDto } from "./dto/account-deletion-preview-response.dto";
import { DeleteAccountQueryDto } from "./dto/delete-account-query.dto";
import { PasswordChangeTicketResponseDto } from "./dto/password-change-ticket-response.dto";
import { UpdateUserDto } from "./dto/update-user.dto";
import { UserLimitsResponseDto } from "./dto/user-limits-response.dto";
import { UserResponseDto } from "./dto/user-response.dto";
import { UsernameAvailabilityQueryDto } from "./dto/username-availability-query.dto";
import { UsernameAvailabilityResponseDto } from "./dto/username-availability-response.dto";
import { UserMapper } from "./mappers/user.mapper";
import { UserAvatarService } from "./user-avatar.service";
import { UsersService } from "./users.service";
import { UserWithDetails } from "./users.types";
import { EventPlanService } from "src/plans/event-plan.service";
import { AllowDeletionInProgress, AllowSuspended } from "src/auth/allow-suspended.decorator";

@ApiTags("users")
@ApiBearerAuth("access-token")
@Controller("users")
@UseGuards(JwtAuthGuard)
@ApiUnauthorizedResponse({ description: "Missing or invalid access token" })
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly userAvatarService: UserAvatarService,
    private readonly credentialsService: CredentialsService,
    private readonly eventPlanService: EventPlanService,
  ) {}

  @Post("me/onboarding")
  @RateLimit("sensitive")
  @ApiOperation({ summary: "Complete user onboarding" })
  @ApiWrappedResponse(UserResponseDto, "Onboarded user profile", 201)
  async completeOnboarding(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateUserDetailsDto,
  ): Promise<UserResponseDto> {
    return this.toResponseDto(await this.usersService.createDetails(user.id, dto));
  }

  @Get("username-availability")
  @RateLimit("lookup")
  @ApiOperation({ summary: "Check whether a username is available" })
  @ApiWrappedResponse(UsernameAvailabilityResponseDto, "Username availability")
  async checkUsernameAvailability(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: UsernameAvailabilityQueryDto,
  ): Promise<UsernameAvailabilityResponseDto> {
    return this.usersService.checkUsernameAvailability(user.id, query.username, query.name);
  }

  @Get("me")
  @AllowSuspended()
  @ApiOperation({ summary: "Get current user" })
  @ApiWrappedResponse(UserResponseDto, "User profile")
  async findMe(@CurrentUser() user: AuthenticatedUser): Promise<UserResponseDto> {
    return this.toResponseDto(await this.usersService.getById(user.id));
  }

  @Get("me/limits")
  @ApiOperation({
    summary: "Get the current user's plan limits and usage",
    description:
      "The caller's active events (events they created that haven't closed, upcoming ones included) against " +
      "their plan's limit, and the one that closes first. ACTIVE_EVENT_LIMIT_REACHED carries only a code and " +
      "a message: read the numbers here. newEvent is what the create form offers. Each event's own limits " +
      "are on the event.",
  })
  @ApiWrappedResponse(UserLimitsResponseDto, "Plan limits and usage")
  async getMyLimits(@CurrentUser() user: AuthenticatedUser): Promise<UserLimitsResponseDto> {
    const [limits, usage, newEvent] = await Promise.all([
      this.eventPlanService.accountLimitsFor(user.id),
      this.eventPlanService.accountUsageFor(user.id),
      this.eventPlanService.newEventTermsFor(user.id),
    ]);
    return UserMapper.toLimitsResponseDto(limits, usage, newEvent);
  }

  @Patch("me")
  @ApiOperation({ summary: "Update current user" })
  @ApiWrappedResponse(UserResponseDto, "Updated user profile")
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() updateUserDto: UpdateUserDto,
  ): Promise<UserResponseDto> {
    return this.toResponseDto(await this.usersService.update(user.id, updateUserDto));
  }

  @Post("me/avatar/upload-url")
  @RateLimit("uploads")
  @ApiOperation({
    summary: "Mint a presigned upload URL for the current user's avatar",
    description:
      "PUT the file to uploadUrl with the declared Content-Type and `If-None-Match: *`. The URL writes its key once: " +
      "a later PUT gets 412 from storage, which means the file already landed.",
  })
  @ApiWrappedResponse(ImageUploadResponseDto, "Upload id with a presigned S3 PUT URL", 201)
  async createAvatarUploadUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateImageUploadDto,
  ): Promise<ImageUploadResponseDto> {
    return this.userAvatarService.createUpload(user.id, dto);
  }

  @Put("me/avatar")
  @ApiOperation({ summary: "Confirm an uploaded avatar and set it on the current user" })
  @ApiWrappedResponse(UserResponseDto, "User profile with the new avatar")
  async confirmAvatarUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ConfirmImageUploadDto,
  ): Promise<UserResponseDto> {
    return this.toResponseDto(await this.userAvatarService.confirmUpload(user.id, dto.uploadId));
  }

  @Delete("me/avatar")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Remove the current user's avatar" })
  @ApiNoContentResponse({ description: "Avatar removed (empty data envelope at runtime)" })
  async removeAvatar(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.userAvatarService.remove(user.id);
  }

  @Post("me/password-change-ticket")
  @HttpCode(HttpStatus.OK)
  @RateLimit("sensitive")
  @ApiOperation({
    summary: "Create a password-change ticket",
    description:
      "Returns an Auth0-hosted URL where the caller sets a new password. " +
      "Only database (auth0|…) identities are eligible. The API never accepts a password.",
  })
  @ApiWrappedResponse(PasswordChangeTicketResponseDto, "Password-change ticket URL")
  @ApiForbiddenResponse({ description: "Caller is not a database identity" })
  async createPasswordChangeTicket(@CurrentUser() user: AuthenticatedUser): Promise<PasswordChangeTicketResponseDto> {
    return this.credentialsService.createPasswordChangeTicket(user.id, user.sub);
  }

  @Get("me/deletion-preview")
  @AllowSuspended()
  @ApiOperation({
    summary: "Preview what deleting the current user would do to their events",
    description:
      "Runs the deletion's own preparation in a transaction that is rolled back, so each outcome is the one " +
      "DELETE /users/me would produce now. Nothing is changed. Suspended accounts may call it: they may delete " +
      "themselves.",
  })
  @ApiWrappedResponse(AccountDeletionPreviewResponseDto, "Outcome per event the caller organizes alone")
  async previewDeletion(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AccountDeletionPreviewQueryDto,
  ): Promise<AccountDeletionPreviewResponseDto> {
    const events = await this.usersService.previewDeletion(user.id, query.photos ?? AccountDeletionPhotoPolicy.KEEP);
    return { events };
  }

  @Delete("me")
  @AllowSuspended()
  @AllowDeletionInProgress()
  @RateLimit("sensitive")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Delete current user",
    description:
      "Checks first that the deletion can finish (Auth0 management access, and Sign in with Apple revocation " +
      "for an Apple identity); if not, 503 ACCOUNT_DELETION_UNAVAILABLE and nothing is changed. An account " +
      "whose deletion has already started may call this again to resume it; every other route answers it " +
      "401 ACCOUNT_DELETION_IN_PROGRESS, as does this one while the background job is finishing it. Once the " +
      "deletion has finished, a retry answers 401 ACCOUNT_DELETED. Any other 401 says nothing about the account.",
  })
  @ApiNoContentResponse({ description: "User deleted (empty data envelope at runtime)" })
  @ApiServiceUnavailableResponse({
    description: "ACCOUNT_DELETION_UNAVAILABLE: the deletion could not finish right now, so nothing was changed",
  })
  async removeMe(@CurrentUser() user: AuthenticatedUser, @Query() query: DeleteAccountQueryDto): Promise<void> {
    return this.usersService.remove(user.id, query.photos);
  }

  private async toResponseDto(user: UserWithDetails): Promise<UserResponseDto> {
    const [avatarUrl, usernameChangeAvailableAt] = await Promise.all([
      this.userAvatarService.getAvatarUrl(user),
      user.details ? this.usersService.usernameChangeAvailableAt(user.id) : null,
    ]);
    return UserMapper.toResponseDto(user, avatarUrl, usernameChangeAvailableAt);
  }
}
