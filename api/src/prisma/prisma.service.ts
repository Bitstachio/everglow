import { Injectable, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { databasePool } from "./database-pool";
import { PrismaClient } from "generated/prisma/client";
import { backgroundWorkDone } from "src/common/shutdown/background-work";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnApplicationShutdown {
  constructor(configService: ConfigService) {
    const adapter = new PrismaPg(databasePool(configService.getOrThrow<string>("DATABASE_URL")));
    super({ adapter });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  /** Runs after the last request is answered (onModuleDestroy runs before). */
  async onApplicationShutdown(): Promise<void> {
    await backgroundWorkDone();
    await this.$disconnect();
  }
}
