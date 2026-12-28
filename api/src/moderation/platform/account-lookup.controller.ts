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
import { AccountLookupService } from "./account-lookup.service";
import {
  AccountDetailResponseDto,
  AccountEventListResponseDto,
  AccountListResponseDto,
} from "./dto/account-lookup-response.dto";
import { SearchAccountsQueryDto } from "./dto/search-accounts-query.dto";
import { PlatformModeratorGuard } from "./platform-moderator.guard";

/** Finding an account to judge it in context (docs/moderation.md §8). Changes nothing. */
@ApiTags("admin")
@ApiBearerAuth("access-token")
@Controller("admin/users")
@DashboardOnly()
@UseGuards(JwtAuthGuard, PlatformModeratorGuard)
@ApiUnauthorizedResponse({ description: "Missing or invalid access token" })
@ApiForbiddenResponse({
  description:
    "PLATFORM_MODERATOR_ONLY: the caller is not a platform moderator. TOKEN_NOT_FOR_ROUTE: the token is the phone " +
    "app's, where only the dashboard's are accepted.",
})
export class AccountLookupController {
  constructor(private readonly accountLookupService: AccountLookupService) {}

  @Get()
  @ApiOperation({
    summary: "Find accounts by username or id (platform moderators)",
    description:
      "Newest first. Every request is logged with the moderator's id (user.listed), without the search text.",
  })
  @ApiWrappedResponse(AccountListResponseDto, "Accounts, newest first")
  async search(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SearchAccountsQueryDto,
  ): Promise<AccountListResponseDto> {
    return this.accountLookupService.search(user.id, query);
  }

  @Get(":userId")
  @ApiOperation({
    summary: "Get an account in context (platform moderators)",
    description:
      "Its events and roles, its bans, and counts of the reports and blocks it made and received. Who blocked it, or " +
      "whom it blocked, is not here. Every request is logged with the moderator's id (user.viewed).",
  })
  @ApiWrappedResponse(AccountDetailResponseDto, "The account")
  @ApiNotFoundResponse({ description: "No account with this id, or it has been deleted" })
  async open(
    @CurrentUser() user: AuthenticatedUser,
    @Param("userId", ParseUUIDPipe) userId: string,
  ): Promise<AccountDetailResponseDto> {
    return this.accountLookupService.open(user.id, userId);
  }

  @Get(":userId/events")
  @ApiOperation({
    summary: "List the events an account is in (platform moderators)",
    description:
      "Last joined first, closed ones included. The account itself comes with the first page. Every request is " +
      "logged with the moderator's id (user.events.listed).",
  })
  @ApiWrappedResponse(AccountEventListResponseDto, "Events, last joined first")
  @ApiNotFoundResponse({ description: "No account with this id, or it has been deleted" })
  async listEvents(
    @CurrentUser() user: AuthenticatedUser,
    @Param("userId", ParseUUIDPipe) userId: string,
    @Query() query: CursorPageQueryDto,
  ): Promise<AccountEventListResponseDto> {
    return this.accountLookupService.listEvents(user.id, userId, query);
  }
}
