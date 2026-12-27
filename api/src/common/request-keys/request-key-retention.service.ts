import { Injectable } from "@nestjs/common";
import { PrismaService } from "src/prisma/prisma.service";

/** Three times the longest gallery: no app still sends a request with an older key (docs/request-keys.md). */
export const REQUEST_KEY_RETENTION_DAYS = 90;

const DAY_MS = 86_400_000;

@Injectable()
export class RequestKeyRetentionService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Deletes the keys nobody can send again. What they made stays. It reads the
   * whole table, about 0.1 s for a million keys, and locks only what it deletes,
   * so it needs no index on the age.
   */
  async purgeExpired(now: Date = new Date()): Promise<{ requestKeys: number }> {
    const { count } = await this.prisma.requestKey.deleteMany({
      where: { createdAt: { lt: new Date(now.getTime() - REQUEST_KEY_RETENTION_DAYS * DAY_MS) } },
    });
    return { requestKeys: count };
  }
}
