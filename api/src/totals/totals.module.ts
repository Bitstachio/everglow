import { Module } from "@nestjs/common";
import { DailyTotalsScheduler } from "./daily-totals.scheduler";
import { DailyTotalsService } from "./daily-totals.service";

@Module({ providers: [DailyTotalsService, DailyTotalsScheduler] })
export class TotalsModule {}
