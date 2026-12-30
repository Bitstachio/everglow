import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiBody,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import type { Response } from "express";
import { pipeline } from "node:stream/promises";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { DashboardOnly } from "src/auth/dashboard-only.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { RateLimit } from "src/common/rate-limit/rate-limit.decorator";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import { DeleteAccountQueryDto } from "src/users/dto/delete-account-query.dto";
import { PLATFORM_RESOLUTION_ACTIONS } from "../moderation.constants";
import { ReportsService } from "../reports.service";
import { ListPlatformReportsQueryDto } from "./dto/list-platform-reports-query.dto";
import {
  RecordAuthorityReportDto,
  ReleaseReportHoldQueryDto,
  ResolvePlatformReportDto,
  SetReportHoldDto,
} from "./dto/platform-report-actions.dto";
import { PlatformReportListResponseDto, PlatformReportResponseDto } from "./dto/platform-report-response.dto";
import {
  EditEventAsPlatformDto,
  LiftReviewDto,
  RemoveCoverQueryDto,
  RestoreEventDto,
  SuspendEventDto,
  UnsuspendUserDto,
} from "./dto/platform-event-actions.dto";
import { PlatformAccountDeletionService } from "./platform-account-deletion.service";
import { PlatformEnforcementService } from "./platform-enforcement.service";
import { PlatformModerationService } from "./platform-moderation.service";
import { PlatformModeratorGuard } from "./platform-moderator.guard";
import { PlatformReportMapper, ReportWithEvidence } from "./platform-report.mapper";
import { PlatformUpholdService } from "./platform-uphold.service";

/** The own-case rule, for the actions on an event (assertNotOwnEvent). */
const OWN_EVENT =
  "403 CANNOT_DECIDE_OWN_CASE when the moderator organizes the event, has an OPEN report about it, or is reported in " +
  "it, unless that report was dismissed.";

/** The own-case rule, for a single report (assertNotAboutModerator). */
const OWN_REPORT =
  "403 CANNOT_HANDLE_OWN_REPORT when it is about the moderator, their photo, a cover they set or an event they " +
  "organize.";

const MODERATOR_REPORTS_STAY =
  "Reports about a moderator stay open, marked TARGET_IS_MODERATOR, each for a verdict of its own. ";

/** What an action does with the values its page showed (assertAsShown). */
const AS_SHOWN =
  "409 CHANGED_SINCE_SHOWN when what the page showed is no longer so: nothing is done, and lastChange says which " +
  "moderator changed it. Sending the same action again is fine: the same moderator gets the same answer, and nothing " +
  "is done twice. ";

/** The same answer, for a decision that deletes photos (assertNoMoreLost). */
const NO_MORE_LOST =
  "Also 409 CHANGED_SINCE_SHOWN when it would now delete more than the page said, because the gallery has closed or " +
  "the last member has left since. ";

/**
 * The platform's moderation tools (docs/moderation.md §8). Platform
 * moderators only: anyone else gets 403 PLATFORM_MODERATOR_ONLY. Every
 * action is audit-logged; looking at evidence is also on the `sensitive` rate
 * limit tier.
 */
@ApiTags("admin")
@ApiBearerAuth("access-token")
@Controller("admin")
@DashboardOnly()
@UseGuards(JwtAuthGuard, PlatformModeratorGuard)
@ApiUnauthorizedResponse({ description: "Missing or invalid access token" })
@ApiForbiddenResponse({
  description:
    "PLATFORM_MODERATOR_ONLY: the caller is not a platform moderator. TOKEN_NOT_FOR_ROUTE: the token is the phone " +
    "app's, where only the dashboard's are accepted.",
})
export class PlatformModerationController {
  constructor(
    private readonly platformModerationService: PlatformModerationService,
    private readonly platformEnforcementService: PlatformEnforcementService,
    private readonly platformUpholdService: PlatformUpholdService,
    private readonly platformAccountDeletionService: PlatformAccountDeletionService,
    private readonly reportsService: ReportsService,
  ) {}

  @Get("reports")
  @ApiOperation({
    summary: "List reports across events (platform moderators)",
    description:
      "The platform's OPEN reports by default, oldest first. Sort by time left or by when they closed. Filter by " +
      "queue, status, reason, event, who filed it or whom it is about, or search by event title or report id. " +
      "Reports about the caller come apart in aboutCaller, whatever the queue, without who filed them or what they say.",
  })
  @ApiWrappedResponse(PlatformReportListResponseDto, "Reports, in the order asked for")
  async listReports(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListPlatformReportsQueryDto,
  ): Promise<PlatformReportListResponseDto> {
    return PlatformReportMapper.toListResponseDto(await this.platformModerationService.listReports(user.id, query));
  }

  @Get("reports/:reportId")
  @ApiOperation({
    summary: "Get a report with who filed it and its evidence summary (platform moderators)",
    description: "Every request is logged with the moderator's id (report.viewed). " + OWN_REPORT,
  })
  @ApiWrappedResponse(PlatformReportResponseDto, "The report")
  async getReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param("reportId", ParseUUIDPipe) reportId: string,
  ): Promise<PlatformReportResponseDto> {
    return this.toResponse(await this.platformModerationService.openReport(reportId, user.id), user.id);
  }

  @Get("reports/:reportId/evidence")
  @RateLimit("sensitive")
  @ApiOperation({
    summary: "Look at what a report is about (platform moderators)",
    description:
      "Streams the evidence copy once there is one, the live object before that, as the raw image with " +
      "Cache-Control: no-store; no URL is handed out. Every request is logged with the moderator's id " +
      "(report.evidence.viewed). 403 EVIDENCE_REPORT_CLOSED for a closed report that isn't held. " +
      "404 EVIDENCE_NOT_AVAILABLE for a member report, or a report whose object was never kept or was discarded. " +
      OWN_REPORT,
  })
  @ApiProduces("image/*", "application/octet-stream")
  @ApiOkResponse({
    description: "The reported image",
    content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } },
  })
  async evidence(
    @CurrentUser() user: AuthenticatedUser,
    @Param("reportId", ParseUUIDPipe) reportId: string,
    @Res() res: Response,
  ): Promise<void> {
    const evidence = await this.platformModerationService.openEvidence(reportId, user.id);
    res.status(HttpStatus.OK);
    res.setHeader("Content-Type", evidence.contentType);
    if (evidence.contentLength !== null) res.setHeader("Content-Length", String(evidence.contentLength));
    // Nothing on the way may keep a copy: not the moderator's browser, not a proxy.
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Content-Disposition", "inline");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      await pipeline(evidence.body, res);
    } catch {
      // The moderator went away mid-stream, or S3 did; the headers are gone,
      // so there is nothing to answer. pipeline() has closed both ends.
    }
  }

  @Patch("reports/:reportId")
  @ApiOperation({
    summary: "Resolve any report (platform moderators)",
    description:
      "The organizer verdicts, on any OPEN report in either queue. Closes every OPEN report on the same target, " +
      "except that DISMISS leaves open the child-safety and intimate-image reports filed for another reason, " +
      "that a removal leaves open the child-safety ones, unless it decides one about the same photo or member, and " +
      "that every other report about a moderator stays open, marked TARGET_IS_MODERATOR. " +
      "REMOVE_PHOTO on a photo that is already gone upholds the reports. A report about the event itself takes " +
      "DISMISS, or REMOVE_PHOTO when it reports an intimate image, which removes the reported cover. " +
      "On a report about a member, REMOVE_PHOTO removes the profile picture it keeps, also once the event or the " +
      "account is gone, and closes the nudity reports on that picture in every event, and the intimate-image ones " +
      "when the report is one. 422 REPORTED_PHOTO_GONE when it keeps none. A DISMISS of a nudity or intimate-image " +
      "report about a member counts for that picture in every event too. " +
      "UPHOLD closes one report about a member or an event as right, when it is for child safety or about a " +
      "moderator (400 on any other, and on an intimate image), once the " +
      "account or event is suspended or gone, or the member is removed from the event: until then 422 " +
      "REPORTED_MEMBER_STILL_ACTIVE or REPORTED_EVENT_STILL_ACTIVE. It needs no report to the authorities; " +
      "authorityReportedAt in the answer is null when there is none. " +
      "409 REPORT_ALREADY_RESOLVED once it is closed. 409 CHANGED_SINCE_SHOWN when a DISMISS would now delete more " +
      "than lossIfDismissed said, or close a report filed after newestTargetReportAt. " +
      "REMOVE_MEMBER on the event's only organizer " +
      "is 422 LAST_ORGANIZER. 403 CANNOT_RESOLVE_OWN_REPORT when the verdict would settle a report the moderator " +
      "filed, or one about them or an event they organize. REMOVE_MEMBER is 403 OWN_REPORT_WAITS for every member of " +
      "an event in which a report about the moderator is OPEN.",
  })
  @ApiWrappedResponse(PlatformReportResponseDto, "The resolved report")
  async resolveReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param("reportId", ParseUUIDPipe) reportId: string,
    @Body() dto: ResolvePlatformReportDto,
  ): Promise<PlatformReportResponseDto> {
    if (dto.action === PLATFORM_RESOLUTION_ACTIONS.UPHOLD) {
      await this.platformUpholdService.uphold(reportId, user.id, dto.photos);
    } else {
      await this.reportsService.resolveAsPlatform(reportId, user.id, dto.action, dto.photos, dto.shown);
    }
    return this.toResponse(await this.platformModerationService.getReport(reportId), user.id);
  }

  @Put("reports/:reportId/hold")
  @ApiOperation({
    summary: "Hold a report and its evidence past the retention window (platform moderators)",
    description: AS_SHOWN + OWN_REPORT,
  })
  @ApiWrappedResponse(PlatformReportResponseDto, "The held report")
  async setHold(
    @CurrentUser() user: AuthenticatedUser,
    @Param("reportId", ParseUUIDPipe) reportId: string,
    @Body() dto: SetReportHoldDto,
  ): Promise<PlatformReportResponseDto> {
    return this.toResponse(
      await this.platformModerationService.setHold(reportId, user.id, dto.until, dto.reason, dto.shown),
      user.id,
    );
  }

  @Delete("reports/:reportId/hold")
  @ApiOperation({
    summary: "Release a report's hold (platform moderators)",
    description: "An actioned intimate image's copy is deleted with it. " + AS_SHOWN + OWN_REPORT,
  })
  @ApiWrappedResponse(PlatformReportResponseDto, "The report, no longer held")
  async releaseHold(
    @CurrentUser() user: AuthenticatedUser,
    @Param("reportId", ParseUUIDPipe) reportId: string,
    @Query() shown: ReleaseReportHoldQueryDto,
  ): Promise<PlatformReportResponseDto> {
    return this.toResponse(await this.platformModerationService.releaseHold(reportId, user.id, shown), user.id);
  }

  @Put("reports/:reportId/authority-report")
  @ApiOperation({
    summary: "Record that a report went to NCMEC or the police (platform moderators)",
    description:
      "Stores the reference and holds the report and its evidence for a year from the submission. " +
      AS_SHOWN +
      OWN_REPORT,
  })
  @ApiWrappedResponse(PlatformReportResponseDto, "The report")
  async recordAuthorityReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param("reportId", ParseUUIDPipe) reportId: string,
    @Body() dto: RecordAuthorityReportDto,
  ): Promise<PlatformReportResponseDto> {
    return this.toResponse(
      await this.platformModerationService.recordAuthorityReport(
        reportId,
        user.id,
        dto.reference,
        dto.shown,
        dto.submittedAt,
      ),
      user.id,
    );
  }

  @Post("events/:eventId/lift-review")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Lift an event's review (platform moderators)",
    description:
      "Joins and uploads work again. Its reports stay as they are; resolve them separately. The photos only the " +
      "review keeps are deleted within the hour once its gallery has closed, and an event nobody is in goes as a " +
      "whole (lossIfReviewEnds). " +
      AS_SHOWN +
      NO_MORE_LOST +
      OWN_EVENT,
  })
  @ApiNoContentResponse({ description: "Review lifted (empty data envelope at runtime)" })
  async liftReview(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Body() { shown }: LiftReviewDto,
  ): Promise<void> {
    await this.platformModerationService.liftReview(eventId, user.id, shown);
  }

  @Post("events/:eventId/suspend")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Suspend an event (platform moderators)",
    description:
      "Hides its photos, cover and description from its members and makes it read-only (403 EVENT_SUSPENDED). " +
      "Its photos are kept for as long as it is suspended, also when its gallery closes meanwhile. " +
      "Closes its OPEN reports about the event itself as EVENT_SUSPENDED, except the child-safety and intimate-image " +
      "ones, which need a verdict of their own. Idempotent. " +
      MODERATOR_REPORTS_STAY +
      "When the reports it closes are all that keeps an event nobody is in, the event is deleted soon after " +
      "(lossIfSuspended): 409 CHANGED_SINCE_SHOWN unless the page said so. " +
      OWN_EVENT,
  })
  @ApiBody({ type: SuspendEventDto, required: false })
  @ApiNoContentResponse({ description: "Event suspended (empty data envelope at runtime)" })
  async suspendEvent(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Body() { shown }: SuspendEventDto,
  ) {
    await this.platformEnforcementService.suspendEvent(eventId, user.id, shown?.loss);
  }

  @Post("events/:eventId/restore")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Restore an event (platform moderators)",
    description:
      "Lifts a suspension, and dismisses its OPEN reports about the event itself, except the child-safety and " +
      "intimate-image ones, which need a verdict of their own. The review ends too, unless one of its reports stays " +
      "open: the event then comes back with status UNDER_REVIEW. The gallery gets back " +
      "the days the suspension took, rounded up to whole days, so one that closed meanwhile is open again with its " +
      "photos. One that had closed before, or that an organizer closed early, stays closed, and its photos are " +
      "removed within the hour. GET /admin/events/{eventId} says the closing date before (galleryClosesAtOnceRestored) " +
      "and after (galleryClosesAt), and lossIfRestored how many photos go. " +
      AS_SHOWN +
      NO_MORE_LOST +
      "And when a report it would dismiss was filed since (newestEventReportAt). " +
      MODERATOR_REPORTS_STAY +
      OWN_EVENT,
  })
  @ApiNoContentResponse({ description: "Event restored (empty data envelope at runtime)" })
  async restoreEvent(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Body() { shown }: RestoreEventDto,
  ) {
    await this.platformEnforcementService.restoreEvent(eventId, user.id, shown);
  }

  @Patch("events/:eventId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Fix a reported event's title (platform moderators)",
    description: AS_SHOWN + OWN_EVENT,
  })
  @ApiNoContentResponse({ description: "Event updated (empty data envelope at runtime)" })
  async editEvent(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Body() { title, shown }: EditEventAsPlatformDto,
  ) {
    await this.platformEnforcementService.editEvent(eventId, user.id, title, shown);
  }

  @Delete("events/:eventId/cover")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Remove a reported event's cover (platform moderators)", description: AS_SHOWN + OWN_EVENT })
  @ApiNoContentResponse({ description: "Cover removed (empty data envelope at runtime)" })
  async removeCover(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Query() { coverVersion }: RemoveCoverQueryDto,
  ) {
    await this.platformEnforcementService.removeCover(eventId, user.id, coverVersion);
  }

  @Delete("events/:eventId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Delete an event (platform moderators)",
    description:
      "Whatever its state. Its OPEN reports close first as EVENT_DELETED and outlive it. Child-safety ones outlive " +
      "it OPEN, for a verdict of their own. " +
      MODERATOR_REPORTS_STAY +
      "403 CANNOT_DECIDE_OWN_CASE when the moderator organizes the event, filed one of those reports, or is reported " +
      "in the event, unless that report was dismissed.",
  })
  @ApiNoContentResponse({ description: "Event deleted (empty data envelope at runtime)" })
  async deleteEvent(@CurrentUser() user: AuthenticatedUser, @Param("eventId", ParseUUIDPipe) eventId: string) {
    await this.platformEnforcementService.deleteEvent(eventId, user.id);
  }

  @Post("users/:userId/suspend")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Suspend an account (platform moderators)",
    description:
      "Every request but reading and deleting the account answers 403 ACCOUNT_SUSPENDED. Closes its OPEN reports as " +
      "ACCOUNT_SUSPENDED, except the child-safety ones, which need a verdict of their own, and suspends the events " +
      "it organizes alone. Idempotent. A platform moderator, the caller included, can't be suspended (403 " +
      "CANNOT_SUSPEND_MODERATOR). 403 CANNOT_DECIDE_OWN_CASE when the moderator has an OPEN report about the account. " +
      "While a report about the moderator is OPEN, every account answers 403 OWN_REPORT_WAITS, before anything else " +
      "is checked: a refusal for one account would say who filed it.",
  })
  @ApiNoContentResponse({ description: "Account suspended (empty data envelope at runtime)" })
  async suspendUser(@CurrentUser() user: AuthenticatedUser, @Param("userId", ParseUUIDPipe) userId: string) {
    await this.platformEnforcementService.suspendUser(userId, user.id);
  }

  @Post("users/:userId/unsuspend")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Lift an account's suspension (platform moderators)",
    description:
      "Takes a deleted account's id too: its suspension is lifted from what the deletion left behind, or from the " +
      "account the person signed in to since. 404 when nothing under that id can be lifted. " +
      AS_SHOWN,
  })
  @ApiNoContentResponse({ description: "Suspension lifted (empty data envelope at runtime)" })
  async unsuspendUser(
    @CurrentUser() user: AuthenticatedUser,
    @Param("userId", ParseUUIDPipe) userId: string,
    @Body() { shown }: UnsuspendUserDto,
  ) {
    await this.platformEnforcementService.unsuspendUser(userId, user.id, shown);
  }

  @Delete("users/:userId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Delete an account for the person it belongs to (platform moderators)",
    description:
      "For someone who asks for it and can't use the app. The same deletion as DELETE /users/me, for good. When it " +
      "can't finish, 503 ACCOUNT_DELETION_UNAVAILABLE and nothing is changed. When it stops halfway, the hourly job " +
      "finishes it, and calling again resumes it. 204 also when it is being deleted already. A platform moderator, " +
      "the caller included, can't be deleted here (403 CANNOT_DELETE_MODERATOR). 403 CANNOT_DECIDE_OWN_CASE and " +
      "OWN_REPORT_WAITS as for suspending an account.",
  })
  @ApiNoContentResponse({ description: "Account deleted (empty data envelope at runtime)" })
  @ApiServiceUnavailableResponse({
    description: "ACCOUNT_DELETION_UNAVAILABLE: the deletion could not finish right now, so nothing was changed",
  })
  async deleteUser(
    @CurrentUser() user: AuthenticatedUser,
    @Param("userId", ParseUUIDPipe) userId: string,
    @Query() { photos }: DeleteAccountQueryDto,
  ) {
    await this.platformAccountDeletionService.deleteUser(userId, user.id, photos);
  }

  /** A single report, with what it says of the event as it is now. */
  private async toResponse(report: ReportWithEvidence, moderatorId: string): Promise<PlatformReportResponseDto> {
    const [lossIfDismissed, newestTargetReportAt, eventHasAnotherCover, memberHasAnotherPicture] = await Promise.all([
      this.reportsService.lossIfDismissed(report, moderatorId),
      this.reportsService.newestTargetReportAt(report, moderatorId),
      this.platformModerationService.eventHasAnotherCover(report, moderatorId),
      this.platformModerationService.memberHasAnotherPicture(report, moderatorId),
    ]);
    return PlatformReportMapper.toResponseDto(report, {
      lossIfDismissed,
      newestTargetReportAt,
      eventHasAnotherCover,
      memberHasAnotherPicture,
    });
  }
}
