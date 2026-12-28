import { Injectable } from "@nestjs/common";
import { ApiException } from "src/common/errors/api.exception";
import { PrismaService } from "src/prisma/prisma.service";
import { isOnPlatformTeam } from "../platform-team";
import { PlatformAccountResponseDto } from "./dto/platform-account-response.dto";

/** The account of whoever is signed in under /admin. */
@Injectable()
export class PlatformAccountService {
  constructor(private readonly prisma: PrismaService) {}

  async getById(userId: string): Promise<PlatformAccountResponseDto> {
    const account = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, platformRole: true, details: { select: { name: true, username: true } } },
    });
    // The role was revoked, or the account deleted, since PlatformModeratorGuard read it.
    if (!account || !isOnPlatformTeam(account.platformRole)) throw new ApiException("PLATFORM_MODERATOR_ONLY");

    return {
      id: account.id,
      name: account.details?.name ?? null,
      username: account.details?.username ?? null,
      role: account.platformRole,
    };
  }
}
