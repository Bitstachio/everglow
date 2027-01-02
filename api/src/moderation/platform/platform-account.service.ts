import { Injectable } from "@nestjs/common";
import { ApiException } from "src/common/errors/api.exception";
import { PrismaService } from "src/prisma/prisma.service";
import { findWorkingModerator } from "../platform-team";
import { PlatformAccountResponseDto } from "./dto/platform-account-response.dto";

/** Who is signed in under /admin. */
@Injectable()
export class PlatformAccountService {
  constructor(private readonly prisma: PrismaService) {}

  async getById(staffId: string): Promise<PlatformAccountResponseDto> {
    const staff = await findWorkingModerator(this.prisma, { id: staffId });
    // Disabled since PlatformModeratorGuard read it.
    if (!staff) throw new ApiException("PLATFORM_MODERATOR_ONLY");

    return { id: staff.id, name: staff.name, username: null, role: staff.role };
  }
}
