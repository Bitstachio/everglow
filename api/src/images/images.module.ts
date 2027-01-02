import { Module } from "@nestjs/common";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { StorageModule } from "src/storage/storage.module";
import { ImageUploadService } from "./image-upload.service";

/**
 * Entity-agnostic single-image uploads. StorageModule is re-exported so a
 * feature that imports this module can also register its `ImageOrphanSource`.
 */
@Module({
  imports: [StorageModule],
  // PhotoPurgeService is stateless; provided here as ModerationModule does.
  providers: [ImageUploadService, PhotoPurgeService],
  exports: [ImageUploadService, StorageModule],
})
export class ImagesModule {}
