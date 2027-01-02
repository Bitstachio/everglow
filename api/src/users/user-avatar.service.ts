import { Injectable } from "@nestjs/common";
import { PinoLogger } from "nestjs-pino";
import { ApiException } from "src/common/errors/api.exception";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import {
  ImageFile,
  ImageSlot,
  ImageUpload,
  ImageUploadService,
  ImageUploadTarget,
} from "src/images/image-upload.service";
import { hiddenAvatarUserIds } from "src/moderation/avatar-visibility";
import { PrismaService } from "src/prisma/prisma.service";
import { USER_AVATAR_S3_KEY_PREFIX } from "./users.constants";
import { UsersService } from "./users.service";
import { OnboardedUser, UserWithDetails } from "./users.types";

/**
 * The profile avatar: `UserDetails.avatarS3Key` and its hash, plus the rules that are about
 * users. Everything about uploading, verifying, replacing, and removing an
 * image is `ImageUploadService` (docs/image-uploads.md).
 *
 * Every method acts on the caller's own id, which the controller takes from
 * the access token; there is no route that names another user's avatar.
 */
@Injectable()
export class UserAvatarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly imageUploads: ImageUploadService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(UserAvatarService.name);
  }

  async createUpload(userId: string, file: ImageFile): Promise<ImageUpload> {
    // The avatar lives on the details row, so there is nothing to set it on
    // before onboarding; refusing here saves the client a wasted upload.
    await this.usersService.getOnboardedById(userId);

    return this.imageUploads.createUpload(this.targetFor(userId), file);
  }

  async confirmUpload(userId: string, uploadId: string): Promise<UserWithDetails> {
    const user = await this.usersService.getOnboardedById(userId);
    const slot = this.slotFor(user);

    const key = await this.imageUploads.confirmUpload(this.targetFor(userId), uploadId, slot);
    // An idempotent re-confirm changed nothing and is not worth a record.
    if (key === slot.currentKey) return user;

    this.logger.info(
      { event: "user.avatar.set", userId, uploadId, replaced: slot.currentKey !== null, audit: true },
      "User avatar set",
    );

    return this.usersService.getById(userId);
  }

  async remove(userId: string): Promise<void> {
    const user = await this.usersService.getOnboardedById(userId);

    const removed = await this.imageUploads.remove(this.slotFor(user));
    if (removed) this.logger.info({ event: "user.avatar.removed", userId, audit: true }, "User avatar removed");
  }

  /** The person's own picture, for their own profile: hiddenAvatarUserIds says whether they see it. */
  async getAvatarUrl(user: UserWithDetails): Promise<string | null> {
    if ((await hiddenAvatarUserIds(this.prisma, user.id, [user])).has(user.id)) return null;
    return this.imageUploads.getDownloadUrl(user.details?.avatarS3Key);
  }

  private targetFor(userId: string): ImageUploadTarget {
    return { prefix: USER_AVATAR_S3_KEY_PREFIX, ownerId: userId };
  }

  private slotFor(user: OnboardedUser): ImageSlot {
    const currentKey = user.details.avatarS3Key;

    return {
      currentKey,
      purge: { event: ALERT_EVENTS.ACCOUNT_PHOTOS_PURGED, userId: user.id },
      // Conditional on the key that was read: of two confirms racing each
      // other only one writes, and the loser is told to retry instead of
      // silently leaving the winner's object referenced by nothing.
      save: async (image) => {
        const { count } = await this.prisma.userDetails.updateMany({
          where: { userId: user.id, avatarS3Key: currentKey },
          data: { avatarS3Key: image?.key ?? null, avatarSha256: image?.sha256 ?? null },
        });
        if (count > 0) return;

        const now = await this.prisma.userDetails.findUnique({
          where: { userId: user.id },
          select: { avatarS3Key: true },
        });
        // The same request sent twice at once: the other one did what this one asks.
        if (now?.avatarS3Key !== (image?.key ?? null)) throw new ApiException("AVATAR_CHANGED_CONCURRENTLY");
      },
    };
  }
}
