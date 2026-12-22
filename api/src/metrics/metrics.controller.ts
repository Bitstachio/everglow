import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiForbiddenResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import { DashboardOnly } from "src/auth/dashboard-only.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import { PlatformModeratorGuard } from "src/moderation/platform/platform-moderator.guard";
import { MetricsRangeQueryDto } from "./dto/metrics-range-query.dto";
import { OverviewMetricsResponseDto } from "./dto/overview-metrics-response.dto";
import { OverviewMetricsService } from "./overview-metrics.service";

/** The numbers behind the admin dashboard's charts (docs/usage-numbers.md). Counts only: nothing here names anyone. */
@ApiTags("admin")
@ApiBearerAuth("access-token")
@Controller("admin/metrics")
@DashboardOnly()
@UseGuards(JwtAuthGuard, PlatformModeratorGuard)
@ApiUnauthorizedResponse({ description: "Missing or invalid access token" })
@ApiForbiddenResponse({
  description:
    "PLATFORM_MODERATOR_ONLY: the caller is not a platform moderator. TOKEN_NOT_FOR_ROUTE: the token is the phone " +
    "app's, where only the dashboard's are accepted.",
})
export class MetricsController {
  constructor(private readonly overviewMetrics: OverviewMetricsService) {}

  @Get("overview")
  @ApiOperation({
    summary: "Get the headline numbers (platform moderators)",
    description:
      "New accounts, events, joins and photos per day, and how things stood last night. A number is null when the day " +
      "wasn't counted, never zero.",
  })
  @ApiWrappedResponse(OverviewMetricsResponseDto, "The numbers of the range")
  async overview(@Query() query: MetricsRangeQueryDto): Promise<OverviewMetricsResponseDto> {
    return this.overviewMetrics.overview(query);
  }
}
