import { Global, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";
import { PinoLogger } from "nestjs-pino";
import { PrismaService } from "src/prisma/prisma.service";
import { RateLimitRejectionLogger } from "./rate-limit-rejection.logger";
import { IpRateLimitGuard } from "./rate-limit.guard";
import { RateLimitStorage } from "./rate-limit.storage";

/**
 * Global so `@RateLimit(...)` works in any feature module without an import:
 * the guard it attaches is instantiated inside the host module and resolves
 * its dependencies (throttler storage, rejection logger) from here.
 */
@Global()
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      // A factory so every application instance gets its own storage.
      inject: [PrismaService, PinoLogger],
      useFactory: (prisma: PrismaService, logger: PinoLogger) => ({
        // Tiers are resolved per request by our guards from the `rateLimit`
        // config, so throttler's apply-every-throttler-to-every-route list stays empty.
        throttlers: [],
        storage: new RateLimitStorage(prisma, logger),
      }),
    }),
  ],
  providers: [RateLimitRejectionLogger, { provide: APP_GUARD, useClass: IpRateLimitGuard }],
  exports: [RateLimitRejectionLogger],
})
export class RateLimitModule {}
