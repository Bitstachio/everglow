import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiForbiddenResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { DashboardOnly } from "src/auth/dashboard-only.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import { PlatformAccountResponseDto } from "./dto/platform-account-response.dto";
import { PlatformAccountService } from "./platform-account.service";
import { PlatformModeratorGuard } from "./platform-moderator.guard";

/** Who the caller is on the platform's team: what the dashboard asks first after a sign-in. */
@ApiTags("admin")
@ApiBearerAuth("access-token")
@Controller("admin/me")
@DashboardOnly()
@UseGuards(JwtAuthGuard, PlatformModeratorGuard)
@ApiUnauthorizedResponse({ description: "Missing or invalid access token" })
@ApiForbiddenResponse({
  description:
    "PLATFORM_MODERATOR_ONLY: the caller has no platform role, or no Everglow account. ACCOUNT_SUSPENDED: the " +
    "account is suspended. TOKEN_NOT_FOR_ROUTE: the token is the phone app's, where only the dashboard's are accepted.",
})
export class PlatformAccountController {
  constructor(private readonly platformAccountService: PlatformAccountService) {}

  @Get()
  @ApiOperation({
    summary: "Get the signed-in platform moderator or admin",
    description: "Their account and role. Signing in to the dashboard never creates an Everglow account.",
  })
  @ApiWrappedResponse(PlatformAccountResponseDto, "The caller's account and role")
  async getMe(@CurrentUser() user: AuthenticatedUser): Promise<PlatformAccountResponseDto> {
    return this.platformAccountService.getById(user.id);
  }
}
