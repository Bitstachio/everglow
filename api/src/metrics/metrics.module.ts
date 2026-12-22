import { Module } from "@nestjs/common";
import { PlatformModeratorGuard } from "src/moderation/platform/platform-moderator.guard";
import { PlansModule } from "src/plans/plans.module";
import { EventMetricsService } from "./event-metrics.service";
import { GrowthMetricsService } from "./growth-metrics.service";
import { MetricsController } from "./metrics.controller";
import { OverviewMetricsService } from "./overview-metrics.service";
import { PlanMetricsService } from "./plan-metrics.service";

/** The admin dashboard's numbers, read only (docs/usage-numbers.md). */
@Module({
  imports: [PlansModule],
  controllers: [MetricsController],
  providers: [
    OverviewMetricsService,
    GrowthMetricsService,
    EventMetricsService,
    PlanMetricsService,
    PlatformModeratorGuard,
  ],
})
export class MetricsModule {}
