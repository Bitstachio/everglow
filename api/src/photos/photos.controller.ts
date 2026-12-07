import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { CurrentUser } from "src/auth/current-user.decorator";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { RateLimit } from "src/common/rate-limit/rate-limit.decorator";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import { ConfirmPhotoResultDto } from "./dto/confirm-photo-result.dto";
import { ConfirmUploadsDto } from "./dto/confirm-uploads.dto";
import { CreateUploadUrlsDto } from "./dto/create-upload-urls.dto";
import { ListPhotoDaysQueryDto } from "./dto/list-photo-days-query.dto";
import { ListPhotosQueryDto } from "./dto/list-photos-query.dto";
import { PhotoDaysResponseDto } from "./dto/photo-days-response.dto";
import { PhotoListResponseDto } from "./dto/photo-list-response.dto";
import { PhotoResponseDto } from "./dto/photo-response.dto";
import { UploadSlotResponseDto } from "./dto/upload-slot-response.dto";
import { PhotoMapper } from "./mappers/photo.mapper";
import { PhotosService } from "./photos.service";

@ApiTags("photos")
@ApiBearerAuth("access-token")
@Controller()
@UseGuards(JwtAuthGuard)
@ApiUnauthorizedResponse({ description: "Missing or invalid access token" })
export class PhotosController {
  constructor(private readonly photosService: PhotosService) {}

  @Post("events/:eventId/photos/upload-urls")
  @RateLimit("uploads")
  @ApiOperation({
    summary: "Mint presigned upload URLs for a batch of photos",
    description:
      "PUT each file to its uploadUrl with the declared Content-Type and `If-None-Match: *`. The URL writes its key " +
      "once: a later PUT gets 412 from storage, which means the file already landed.",
  })
  @ApiWrappedResponse(UploadSlotResponseDto, "Upload slots with presigned S3 PUT URLs", 201)
  async createUploadUrls(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Body() dto: CreateUploadUrlsDto,
  ): Promise<UploadSlotResponseDto[]> {
    return this.photosService.createUploadSlots(eventId, user.id, dto.files);
  }

  @Post("events/:eventId/photos/confirm")
  @ApiOperation({
    summary: "Confirm uploaded photos and mark them ready",
    description:
      "Per-photo verdicts. 422 PHOTO_REJECTED_MATCHES_REMOVED_IMAGE when any photo has the bytes of an image the " +
      "platform removed: those uploads are discarded and nothing else changes, so confirm the rest again (the " +
      "discarded ids then answer NOT_FOUND).",
  })
  @ApiWrappedResponse(ConfirmPhotoResultDto, "Per-photo verification result", 201)
  async confirmUploads(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Body() dto: ConfirmUploadsDto,
  ): Promise<ConfirmPhotoResultDto[]> {
    return this.photosService.confirmUploads(eventId, user.id, dto.photoIds);
  }

  @Get("events/:eventId/photos")
  @ApiOperation({
    summary: "List ready photos in an event (cursor-paginated)",
    description:
      "Empty once the event's gallery has closed (galleryState CLOSED), for every member, organizers included. " +
      "Optional filters: addedById (uploaders), createdAfter/createdBefore (upload time). Filters combine with " +
      "AND; empty matches return an empty page.",
  })
  @ApiWrappedResponse(PhotoListResponseDto, "Photos with presigned download URLs, newest first")
  async listPhotos(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Query() query: ListPhotosQueryDto,
  ): Promise<PhotoListResponseDto> {
    const page = await this.photosService.listPhotos(eventId, user.id, query);
    return PhotoMapper.toListResponseDto(page.items, page.nextCursor);
  }

  @Get("events/:eventId/photos/days")
  @ApiOperation({
    summary: "List the days an event has photos, with a count per day",
    description:
      "The calendar days in timeZone (default: the event's timezone) on which GET /events/:eventId/photos has " +
      "photos for the caller, newest first. Same membership, visibility and addedById filter as that list, so a " +
      "day's count is what the list returns with createdAfter / createdBefore at that day's start and end. Empty " +
      "once the gallery has closed.",
  })
  @ApiWrappedResponse(PhotoDaysResponseDto, "Days with photos, newest first")
  async listPhotoDays(
    @CurrentUser() user: AuthenticatedUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Query() query: ListPhotoDaysQueryDto,
  ): Promise<PhotoDaysResponseDto> {
    return this.photosService.listPhotoDays(eventId, user.id, query);
  }

  @Get("photos/:photoId")
  @ApiOperation({ summary: "Get a photo by ID", description: "404 once the photo's gallery has closed." })
  @ApiWrappedResponse(PhotoResponseDto, "Photo with presigned download URL")
  async findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param("photoId", ParseUUIDPipe) photoId: string,
  ): Promise<PhotoResponseDto> {
    return PhotoMapper.toResponseDto(await this.photosService.findOne(photoId, user.id));
  }

  @Delete("photos/:photoId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a photo" })
  @ApiNoContentResponse({ description: "Photo deleted (empty data envelope at runtime)" })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param("photoId", ParseUUIDPipe) photoId: string,
  ): Promise<void> {
    return this.photosService.deletePhoto(photoId, user.id);
  }
}
