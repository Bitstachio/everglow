import { Injectable, NotFoundException } from "@nestjs/common";
import { AccountDeletionPhotoPolicy } from "generated/prisma/client";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { ApiException } from "src/common/errors/api.exception";
import { PrismaService } from "src/prisma/prisma.service";
import { UsersService } from "src/users/users.service";
import { assertNoOwnReportWaits, assertNotOwnCase } from "../own-case";
import { isOnPlatformTeam } from "../platform-team";

/**
 * Deletes an account for someone who asked for it and can't use the app
 * (docs/moderation.md §8). The deletion is the app's own (UsersService.remove).
 */
@Injectable()
export class PlatformAccountDeletionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
  ) {}

  /** Refused as suspending the account is, and in the same order (PlatformEnforcementService.suspendUser). */
  async deleteUser(userId: string, moderatorId: string, photos: AccountDeletionPhotoPolicy): Promise<void> {
    await assertNoOwnReportWaits(this.prisma, moderatorId);
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { platformRole: true } });
    if (!user) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("User", "ID", userId));
    if (userId === moderatorId || isOnPlatformTeam(user.platformRole)) {
      throw new ApiException("CANNOT_DELETE_MODERATOR");
    }
    await assertNotOwnCase(this.prisma, moderatorId, { reportedUserId: userId });

    try {
      await this.usersService.remove(userId, photos, moderatorId);
    } catch (error) {
      // Another pass is deleting it right now, which is what was asked. The app's 401 would sign the moderator out.
      if (error instanceof ApiException && error.code === "ACCOUNT_DELETION_IN_PROGRESS") return;
      throw error;
    }
  }
}
