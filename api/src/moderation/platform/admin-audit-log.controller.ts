import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiForbiddenResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { DashboardOnly } from "src/auth/dashboard-only.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import { AdminAuditLogService } from "./admin-audit-log.service";
import { AdminAuditListResponseDto } from "./dto/admin-audit-response.dto";
import { ListAdminAuditQueryDto } from "./dto/list-admin-audit-query.dto";
import { PlatformModeratorGuard } from "./platform-moderator.guard";

/** The record of what moderators and admins did (docs/moderation.md §8). Read only: no route changes an entry. */
@ApiTags("admin")
@ApiBearerAuth("access-token")
@Controller("admin/audit-log")
@DashboardOnly()
@UseGuards(JwtAuthGuard, PlatformModeratorGuard)
@ApiUnauthorizedResponse({ description: "Missing or invalid access token" })
@ApiForbiddenResponse({
  description:
    "PLATFORM_MODERATOR_ONLY: the caller is not a platform moderator. TOKEN_NOT_FOR_ROUTE: the token is the phone " +
    "app's, where only the dashboard's are accepted.",
})
export class AdminAuditLogController {
  constructor(private readonly adminAuditLogService: AdminAuditLogService) {}

  @Get()
  @ApiOperation({
    summary: "List what moderators did (platform moderators)",
    description:
      "Newest first. Filter by who did it, by action and by date. Names and titles are today's, and null once the " +
      "account or event is gone. What other moderators did to a report about the caller, to an open report they filed, or " +
      "to an event or account that is their own case, is left out.",
  })
  @ApiWrappedResponse(AdminAuditListResponseDto, "The entries, newest first")
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListAdminAuditQueryDto,
  ): Promise<AdminAuditListResponseDto> {
    return this.adminAuditLogService.list(user.id, query);
  }
}
