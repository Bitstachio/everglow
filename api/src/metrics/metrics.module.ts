import { Module } from "@nestjs/common";
import { PlatformModeratorGuard } from "src/moderation/platform/platform-moderator.guard";
import { GrowthMetricsService } from "./growth-metrics.service";
import { MetricsController } from "./metrics.controller";
import { OverviewMetricsService } from "./overview-metrics.service";

/** The admin dashboard's numbers, read only (docs/usage-numbers.md). */
@Module({
  controllers: [MetricsController],
  providers: [OverviewMetricsService, GrowthMetricsService, PlatformModeratorGuard],
})
export class MetricsModule {}
