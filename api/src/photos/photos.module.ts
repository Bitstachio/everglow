import { Module } from "@nestjs/common";
import { CaslModule } from "src/casl/casl.module";
import { ImagesModule } from "src/images/images.module";
import { ModerationModule } from "src/moderation/moderation.module";
import { NotificationsModule } from "src/notifications/notifications.module";
import { PlansModule } from "src/plans/plans.module";
import { StorageModule } from "src/storage/storage.module";
import { GalleryCloseScheduler } from "./gallery-close.scheduler";
import { GalleryCloseService } from "./gallery-close.service";
import { GalleryClosingReminderScheduler } from "./gallery-closing-reminder.scheduler";
import { GalleryClosingReminderService } from "./gallery-closing-reminder.service";
import { NewPhotosNotifyScheduler } from "./new-photos-notify.scheduler";
import { NewPhotosNotifyService } from "./new-photos-notify.service";
import { PhotoHashBackfillScheduler } from "./photo-hash-backfill.scheduler";
import { PhotoHashBackfillService } from "./photo-hash-backfill.service";
import { PhotoDerivativeOrphanSource } from "./photo-derivative-orphan-source";
import { PhotoOrphanSource } from "./photo-orphan-source";
import { PhotoPendingCleanupScheduler } from "./photo-pending-cleanup.scheduler";
import { PhotoPendingCleanupService } from "./photo-pending-cleanup.service";
import { PhotoPurgeService } from "./photo-purge.service";
import { PhotoStorageService } from "./photo-storage.service";
import { PhotosController } from "./photos.controller";
import { PhotosService } from "./photos.service";

@Module({
  imports: [CaslModule, ImagesModule, ModerationModule, NotificationsModule, PlansModule, StorageModule],
  controllers: [PhotosController],
  providers: [
    PhotosService,
    PhotoStorageService,
    PhotoPurgeService,
    PhotoPendingCleanupService,
    PhotoPendingCleanupScheduler,
    PhotoOrphanSource,
    PhotoDerivativeOrphanSource,
    GalleryCloseService,
    GalleryCloseScheduler,
    GalleryClosingReminderService,
    GalleryClosingReminderScheduler,
    NewPhotosNotifyService,
    NewPhotosNotifyScheduler,
    PhotoHashBackfillService,
    PhotoHashBackfillScheduler,
  ],
  exports: [PhotosService, PhotoStorageService, PhotoPurgeService, GalleryClosingReminderService],
})
export class PhotosModule {}
