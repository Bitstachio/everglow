import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { ApiException } from "src/common/errors/api.exception";
import { ChangedSinceShownException } from "src/common/errors/changed-since-shown.exception";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { recordAdminAction } from "../admin-audit";
import { assertNoOwnReportWaits, assertNotOwnCase } from "../own-case";
import { ImageStream, openOnRecord } from "./image-stream";
import { pictureVersionOf } from "./profile-pictures";
import { assertAsShown } from "./shown-state";

/**
 * A person's profile picture on their account's page (docs/moderation.md §8):
 * a moderator looks at it and can remove it without a report and without
 * suspending the account. A verdict on a report does the same with the picture
 * that the report keeps (ReportsService).
 */
@Injectable()
export class AccountPictureService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
    private readonly photoPurgeService: PhotoPurgeService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /** Opens the picture that the page is about, never one set since: each look is recorded under the moderator's id. */
  async open(userId: string, moderatorId: string, pictureVersion: string): Promise<ImageStream> {
    const key = await this.keyOf(this.prisma, userId);
    if (!key || pictureVersionOf(key) !== pictureVersion) throw new ChangedSinceShownException(null);

    const object = await openOnRecord(this.s3Service, key, () =>
      recordAdminAction(this.prisma, {
        action: "ACCOUNT_PICTURE_VIEWED",
        actorId: moderatorId,
        targetUserId: userId,
        details: { pictureVersion },
      }),
    );
    if (!object)
      throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Profile picture", "user ID", userId));

    this.logger.info(
      { event: "user.picture.viewed", userId, moderatorId, audit: true },
      "A moderator opened a profile picture",
    );
    return {
      body: object.body,
      contentType: object.contentType ?? "application/octet-stream",
      contentLength: object.contentLength ?? null,
    };
  }

  /**
   * Removes the picture that the page is about. It settles no report: one that
   * is OPEN keeps its copy and waits for a verdict.
   *
   * Refused as suspending the account is, and in the same order
   * (PlatformEnforcementService.suspendUser), except that it may be another
   * moderator's picture: unlike a suspension, this keeps nobody out of /admin.
   *
   * The row lets go of the picture first. A report saved by then is there to
   * be found, so its copy is made before the object is deleted
   * (PhotoPurgeService).
   */
  async remove(userId: string, moderatorId: string, pictureVersion: string): Promise<void> {
    await assertNoOwnReportWaits(this.prisma, moderatorId);

    const removedKey = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "UserDetails" WHERE "userId" = ${userId}::uuid FOR UPDATE`;
      const key = await this.keyOf(tx, userId);
      if (userId === moderatorId) throw new ApiException("CANNOT_DECIDE_OWN_CASE");
      await assertNotOwnCase(tx, moderatorId, { reportedUserId: userId });
      const isRepeat = await assertAsShown(tx, {
        moderatorId,
        shown: { pictureVersion },
        current: { pictureVersion: pictureVersionOf(key) },
        // A picture never comes back under the same key, so the one the page showed is gone.
        asked: { action: "ACCOUNT_PICTURE_REMOVED", isSo: true },
        whoChanged: () =>
          tx.adminAuditEntry.findFirst({
            where: {
              targetUserId: userId,
              action: "ACCOUNT_PICTURE_REMOVED",
              details: { path: ["pictureVersion"], equals: pictureVersion },
            },
          }),
      });
      if (isRepeat) return null;

      await tx.userDetails.update({ where: { userId }, data: { avatarS3Key: null, avatarSha256: null } });
      await recordAdminAction(tx, {
        action: "ACCOUNT_PICTURE_REMOVED",
        actorId: moderatorId,
        targetUserId: userId,
        details: { pictureVersion },
      });
      return key;
    });
    if (!removedKey) return;

    await this.photoPurgeService.purgeObjects([removedKey], {
      event: ALERT_EVENTS.ACCOUNT_PHOTOS_PURGED,
      userId,
      moderatorId,
    });
    this.logger.info(
      { event: "user.picture.removed_by_platform", userId, moderatorId, audit: true },
      "Profile picture removed",
    );
  }

  /** Null without a picture, and for someone who hasn't finished signing up. */
  private async keyOf(db: Prisma.TransactionClient, userId: string): Promise<string | null> {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { details: { select: { avatarS3Key: true } } },
    });
    if (!user) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("User", "ID", userId));
    return user.details?.avatarS3Key ?? null;
  }
}
