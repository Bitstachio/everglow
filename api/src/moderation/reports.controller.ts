import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { RateLimit } from "src/common/rate-limit/rate-limit.decorator";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import { CreateReportDto } from "./dto/create-report.dto";
import { ListReportsQueryDto } from "./dto/list-reports-query.dto";
import { ReportListResponseDto } from "./dto/report-list-response.dto";
import { ReportReceiptResponseDto } from "./dto/report-receipt-response.dto";
import { ReportResponseDto } from "./dto/report-response.dto";
import { ResolveReportDto } from "./dto/resolve-report.dto";
import { ReportMapper } from "./mappers/report.mapper";
import { REPORT_DAILY_LIMIT_WINDOW_HOURS, REPORT_DISMISSAL_COOLDOWN_DAYS } from "./moderation.constants";
import { ReportsService } from "./reports.service";

/** The cooldown after a dismissal, as each report endpoint documents it (docs/moderation.md §2). */
const recentlyDismissed = (target: "it" | "them") =>
  `409 REPORT_RECENTLY_DISMISSED within ${REPORT_DISMISSAL_COOLDOWN_DAYS} days of the caller's report on ${target} ` +
  "being dismissed. ";

/** The limit on new reports, as each report endpoint documents it. The number is a setting, so it isn't named here. */
const dailyLimit =
  `429 REPORT_DAILY_LIMIT_REACHED once the caller filed as many new reports in the event as ` +
  `${REPORT_DAILY_LIMIT_WINDOW_HOURS} hours allow (REPORT_DAILY_LIMIT). Child-safety and intimate-image reports are ` +
  "neither limited nor counted.";

@ApiTags("moderation")
@ApiBearerAuth("access-token")
@Controller()
@UseGuards(JwtAuthGuard)
@ApiUnauthorizedResponse({ description: "Missing or invalid access token" })
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Post("photos/:photoId/reports")
  @RateLimit("sensitive")
  @ApiOperation({
    summary: "Report a photo",
    description:
      "Any member of the photo's event. The photo is hidden from the reporter at once. " +
      "Idempotent: while the caller's earlier report on the photo is still OPEN, that report is returned. " +
      recentlyDismissed("it") +
      dailyLimit,
  })
  @ApiWrappedResponse(ReportReceiptResponseDto, "The caller's open report on the photo", 201)
  async reportPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param("photoId", ParseUUIDPipe) photoId: string,
    @Body() dto: CreateReportDto,
  ): Promise<ReportReceiptResponseDto> {
    return ReportMapper.toReceiptDto(await this.reportsService.reportPhoto(photoId, user.id, dto));
  }

  @Post("events/:eventId/participants/:targetUserId/reports")
  @RateLimit("sensitive")
  @ApiOperation({
    summary: "Report a member of an event",
    description:
      "Any member of the event, about any other member. The report keeps the profile picture they have now. " +
      "The intimate-image reason is for that picture: 400 when they have none. " +
      "Idempotent: while the caller's earlier report on the member is still OPEN, that report is returned. " +
      recentlyDismissed("them") +
      dailyLimit,
  })
  @ApiWrappedResponse(ReportReceiptResponseDto, "The caller's open report on the member", 201)
  async reportMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Param("targetUserId", ParseUUIDPipe) targetUserId: string,
    @Body() dto: CreateReportDto,
  ): Promise<ReportReceiptResponseDto> {
    return ReportMapper.toReceiptDto(await this.reportsService.reportMember(eventId, targetUserId, user.id, dto));
  }

  @Post("events/:eventId/reports")
  @RateLimit("sensitive")
  @ApiOperation({
    summary: "Report an event",
    description:
      "Any member of the event, about the event itself: its cover, title or description, or the event as a whole " +
      "(the note can say which). Reviewed by the platform, never by the event's organizers. " +
      "Idempotent: while the caller's earlier report on the event is still OPEN, that report is returned. " +
      recentlyDismissed("it") +
      dailyLimit,
  })
  @ApiWrappedResponse(ReportReceiptResponseDto, "The caller's open report on the event", 201)
  async reportEvent(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Body() dto: CreateReportDto,
  ): Promise<ReportReceiptResponseDto> {
    return ReportMapper.toReceiptDto(await this.reportsService.reportEvent(eventId, user.id, dto));
  }

  @Get("events/:eventId/reports")
  @ApiOperation({
    summary: "List an event's reports (organizers only, cursor-paginated)",
    description:
      "The event's photo and member reports, in both queues. Never reports about the event itself, child-safety " +
      "or intimate-image reports, nor reports about the caller or their own photos.",
  })
  @ApiWrappedResponse(ReportListResponseDto, "Reports, newest first")
  async listReports(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Query() query: ListReportsQueryDto,
  ): Promise<ReportListResponseDto> {
    return ReportMapper.toListResponseDto(await this.reportsService.listReports(eventId, user.id, query));
  }

  @Patch("reports/:reportId")
  @RateLimit("sensitive")
  @ApiOperation({
    summary: "Resolve a report (organizers only)",
    description:
      "Not available to the organizer the report is about. Resolving never deletes anything by itself. " +
      "409 REPORT_ALREADY_RESOLVED once it is closed, and 409 CHANGED_SINCE_SHOWN when DISMISS would close a report " +
      "filed after `shown`: nothing is done, and the reports have to be read again.",
  })
  @ApiWrappedResponse(ReportResponseDto, "Resolved report")
  async resolveReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param("reportId", ParseUUIDPipe) reportId: string,
    @Body() dto: ResolveReportDto,
  ): Promise<ReportResponseDto> {
    return ReportMapper.toResponseDto(
      await this.reportsService.resolveReport(reportId, user.id, dto.action, dto.photos, dto.shown),
    );
  }
}
