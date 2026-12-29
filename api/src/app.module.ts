import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { ScheduleModule } from "@nestjs/schedule";
import { LoggerModule } from "nestjs-pino";
import { AppController } from "./app.controller";
import { AppService } from "./app.service";
import { AppVersionsModule } from "./app-versions/app-versions.module";
import { AuthModule } from "./auth/auth.module";
import { CaslModule } from "./casl/casl.module";
import { buildLoggerConfig } from "./common/logging/logging.config";
import { RateLimitModule } from "./common/rate-limit/rate-limit.module";
import { RequestKeysModule } from "./common/request-keys/request-keys.module";
import { SchedulingModule } from "./common/scheduling/scheduling.module";
import appleConfig from "./config/apple.config";
import appVersionsConfig from "./config/app-versions.config";
import auth0Config from "./config/auth0.config";
import awsConfig from "./config/aws.config";
import { validateEnv } from "./config/env";
import moderationConfig from "./config/moderation.config";
import notificationsConfig from "./config/notifications.config";
import photosConfig from "./config/photos.config";
import storageConfig from "./config/storage.config";
import rateLimitConfig from "./config/rate-limit.config";
import usersConfig from "./config/users.config";
import { EventsModule } from "./events/events.module";
import { HealthModule } from "./health/health.module";
import { MetricsModule } from "./metrics/metrics.module";
import { EvidenceModule } from "./moderation/evidence/evidence.module";
import { ModerationModule } from "./moderation/moderation.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { PlatformModerationModule } from "./moderation/platform/platform-moderation.module";
import { PhotosModule } from "./photos/photos.module";
import { PrismaModule } from "./prisma/prisma.module";
import { AppleSiwaModule } from "./sdk/apple/apple-siwa.module";
import { Auth0ManagementModule } from "./sdk/auth0/auth0-management.module";
import { S3Module } from "./sdk/aws/s3/s3.module";
import { ExpoPushModule } from "./sdk/expo/expo-push.module";
import { TotalsModule } from "./totals/totals.module";
import { UsersModule } from "./users/users.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      load: [
        appleConfig,
        appVersionsConfig,
        auth0Config,
        awsConfig,
        moderationConfig,
        notificationsConfig,
        photosConfig,
        rateLimitConfig,
        storageConfig,
        usersConfig,
      ],
      envFilePath: ".env",
    }),
    ScheduleModule.forRoot(),
    SchedulingModule,
    RateLimitModule,
    AuthModule,
    UsersModule,
    CaslModule,
    PrismaModule,
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: buildLoggerConfig,
    }),
    EventsModule,
    S3Module,
    AppleSiwaModule,
    Auth0ManagementModule,
    ExpoPushModule,
    PhotosModule,
    NotificationsModule,
    ModerationModule,
    EvidenceModule,
    PlatformModerationModule,
    TotalsModule,
    MetricsModule,
    RequestKeysModule,
    HealthModule,
    AppVersionsModule,
  ],

  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
