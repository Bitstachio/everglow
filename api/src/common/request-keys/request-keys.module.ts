import { Module } from "@nestjs/common";
import { RequestKeyRetentionScheduler } from "./request-key-retention.scheduler";
import { RequestKeyRetentionService } from "./request-key-retention.service";

@Module({ providers: [RequestKeyRetentionService, RequestKeyRetentionScheduler] })
export class RequestKeysModule {}
