import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiForbiddenResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { DashboardOnly } from "src/auth/dashboard-only.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import { PlatformModeratorGuard } from "src/moderation/platform/platform-moderator.guard";
import { AppHealthService } from "./app-health.service";
import { AppHealthResponseDto } from "./dto/app-health-response.dto";
import { EventMetricsResponseDto } from "./dto/event-metrics-response.dto";
import { GrowthMetricsResponseDto } from "./dto/growth-metrics-response.dto";
import { MetricsRangeQueryDto } from "./dto/metrics-range-query.dto";
import { OverviewMetricsResponseDto } from "./dto/overview-metrics-response.dto";
import { PlanMetricsResponseDto } from "./dto/plan-metrics-response.dto";
import { SafetyMetricsResponseDto } from "./dto/safety-metrics-response.dto";
import { EventMetricsService } from "./event-metrics.service";
import { GrowthMetricsService } from "./growth-metrics.service";
import { OverviewMetricsService } from "./overview-metrics.service";
import { PlanMetricsService } from "./plan-metrics.service";
import { SafetyMetricsService } from "./safety-metrics.service";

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
  constructor(
    private readonly overviewMetrics: OverviewMetricsService,
    private readonly growthMetrics: GrowthMetricsService,
    private readonly eventMetrics: EventMetricsService,
    private readonly planMetrics: PlanMetricsService,
    private readonly safetyMetrics: SafetyMetricsService,
    private readonly health: AppHealthService,
  ) {}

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

  @Get("growth")
  @ApiOperation({
    summary: "Get where new accounts come from (platform moderators)",
    description: "The accounts made in the range, by how their first event came about and how far they have come.",
  })
  @ApiWrappedResponse(GrowthMetricsResponseDto, "The numbers of the range")
  async growth(@Query() query: MetricsRangeQueryDto): Promise<GrowthMetricsResponseDto> {
    return this.growthMetrics.growth(query);
  }

  @Get("events")
  @ApiOperation({
    summary: "Get how events turn out (platform moderators)",
    description:
      "Told by the galleries that closed in the range: how many people were in them, how many added photos and when. " +
      "`openGalleries` is about now, whatever the range.",
  })
  @ApiWrappedResponse(EventMetricsResponseDto, "The numbers of the range")
  async events(@Query() query: MetricsRangeQueryDto): Promise<EventMetricsResponseDto> {
    return this.eventMetrics.events(query);
  }

  @Get("plans")
  @ApiOperation({
    summary: "Get where the plan gets in the way (platform moderators)",
    description:
      "How often each limit refused someone, how much is stored, and how full galleries were when they closed. `plan` " +
      "holds the limits as they are now.",
  })
  @ApiWrappedResponse(PlanMetricsResponseDto, "The numbers of the range")
  async plans(@Query() query: MetricsRangeQueryDto): Promise<PlanMetricsResponseDto> {
    return this.planMetrics.plans(query);
  }

  @Get("safety")
  @ApiOperation({
    summary: "Get whether moderation keeps up (platform moderators)",
    description:
      "Reports filed in the range and what became of them, and how long moderators took. `open`, and an intimate " +
      "image's `overdue`, are about now, whatever the range. A `from` so old that closed reports of that day are deleted is refused.",
  })
  @ApiWrappedResponse(SafetyMetricsResponseDto, "The numbers of the range")
  async safety(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: MetricsRangeQueryDto,
  ): Promise<SafetyMetricsResponseDto> {
    return this.safetyMetrics.safety(user.id, query);
  }

  @Get("app-health")
  @ApiOperation({
    summary: "Get whether the background work is getting done (platform moderators)",
    description:
      "How every scheduled job is doing now, the push notifications of the last 24 hours, and what is stuck. Each " +
      "request uses the database, which sleeps when nobody does, so don't ask on a short timer.",
  })
  @ApiWrappedResponse(AppHealthResponseDto, "How things are now")
  async appHealth(): Promise<AppHealthResponseDto> {
    return this.health.appHealth();
  }
}
