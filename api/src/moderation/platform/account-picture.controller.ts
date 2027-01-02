import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import type { Response } from "express";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { DashboardOnly } from "src/auth/dashboard-only.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { RateLimit } from "src/common/rate-limit/rate-limit.decorator";
import { AccountPictureService } from "./account-picture.service";
import { AccountPictureQueryDto } from "./dto/account-picture-query.dto";
import { sendImage } from "./image-stream";
import { PlatformModeratorGuard } from "./platform-moderator.guard";

/** The profile picture on an account's page (docs/moderation.md §8). */
@ApiTags("admin")
@ApiBearerAuth("access-token")
@Controller("admin/users/:userId/picture")
@DashboardOnly()
@UseGuards(JwtAuthGuard, PlatformModeratorGuard)
@ApiUnauthorizedResponse({ description: "Missing or invalid access token" })
@ApiForbiddenResponse({
  description:
    "PLATFORM_MODERATOR_ONLY: the caller is not a platform moderator. TOKEN_NOT_FOR_ROUTE: the token is the phone " +
    "app's, where only the dashboard's are accepted.",
})
export class AccountPictureController {
  constructor(private readonly accountPictureService: AccountPictureService) {}

  @Get()
  @RateLimit("sensitive")
  @ApiOperation({
    summary: "Look at an account's profile picture (platform moderators)",
    description:
      "Streams the raw image with Cache-Control: no-store; no URL is handed out. It opens for moderators also while " +
      "it is hidden from everyone else. Every look is in the audit log as ACCOUNT_PICTURE_VIEWED. " +
      "409 CHANGED_SINCE_SHOWN when the account has another picture now, or none.",
  })
  @ApiProduces("image/*", "application/octet-stream")
  @ApiOkResponse({
    description: "The profile picture",
    content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } },
  })
  @ApiNotFoundResponse({ description: "No account with this id, or the picture's file is gone" })
  async view(
    @CurrentUser() user: AuthenticatedUser,
    @Param("userId", ParseUUIDPipe) userId: string,
    @Query() { pictureVersion }: AccountPictureQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    await sendImage(res, await this.accountPictureService.open(userId, user.id, pictureVersion));
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Remove an account's profile picture (platform moderators)",
    description:
      "The account stays as it is otherwise, and nobody is notified. A picture that an OPEN report is about is " +
      "copied to evidence first, and the report stays OPEN. 409 CHANGED_SINCE_SHOWN when the account has another " +
      "picture now, or none: nothing is done, and lastChange says which moderator removed it. Sending the same " +
      "request again is fine: the same moderator gets the same answer, and nothing is done twice. " +
      "403 OWN_REPORT_WAITS while a report about the moderator is OPEN, whoever the account is. " +
      "403 CANNOT_DECIDE_OWN_CASE for their own account, or when they have an OPEN report about it.",
  })
  @ApiNoContentResponse({ description: "Picture removed (empty data envelope at runtime)" })
  @ApiNotFoundResponse({ description: "No account with this id, or it has been deleted" })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param("userId", ParseUUIDPipe) userId: string,
    @Query() { pictureVersion }: AccountPictureQueryDto,
  ): Promise<void> {
    await this.accountPictureService.remove(userId, user.id, pictureVersion);
  }
}
