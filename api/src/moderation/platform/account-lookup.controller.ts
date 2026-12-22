import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiForbiddenResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { DashboardOnly } from "src/auth/dashboard-only.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import { AccountLookupService } from "./account-lookup.service";
import { AccountListResponseDto } from "./dto/account-lookup-response.dto";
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
}
