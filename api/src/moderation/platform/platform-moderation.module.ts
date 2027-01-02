import { Module } from "@nestjs/common";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { PlansModule } from "src/plans/plans.module";
import { UsersModule } from "src/users/users.module";
import { ModerationModule } from "../moderation.module";
import { AccountLookupController } from "./account-lookup.controller";
import { AccountLookupService } from "./account-lookup.service";
import { AccountPictureController } from "./account-picture.controller";
import { AccountPictureService } from "./account-picture.service";
import { AdminAuditLogController } from "./admin-audit-log.controller";
import { AdminAuditLogService } from "./admin-audit-log.service";
import { EventLookupController } from "./event-lookup.controller";
import { EventLookupService } from "./event-lookup.service";
import { PlatformAccountDeletionService } from "./platform-account-deletion.service";
import { PlatformAccountController } from "./platform-account.controller";
import { PlatformAccountService } from "./platform-account.service";
import { PlatformEnforcementService } from "./platform-enforcement.service";
import { PlatformModerationController } from "./platform-moderation.controller";
import { PlatformModerationService } from "./platform-moderation.service";
import { PlatformModeratorGuard } from "./platform-moderator.guard";
import { PlatformUpholdService } from "./platform-uphold.service";

/** The platform's moderation tools under /admin (docs/moderation.md §8). */
@Module({
  imports: [ModerationModule, PlansModule, UsersModule],
  controllers: [
    PlatformAccountController,
    AccountLookupController,
    AccountPictureController,
    EventLookupController,
    PlatformModerationController,
    AdminAuditLogController,
  ],
  // PhotoPurgeService is stateless; provided here as ModerationModule does.
  providers: [
    PlatformAccountService,
    PlatformAccountDeletionService,
    AccountLookupService,
    AccountPictureService,
    EventLookupService,
    AdminAuditLogService,
    PlatformModerationService,
    PlatformEnforcementService,
    PlatformUpholdService,
    PlatformModeratorGuard,
    PhotoPurgeService,
  ],
})
export class PlatformModerationModule {}
