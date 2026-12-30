import { ApiProperty } from "@nestjs/swagger";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { ALLOWED_PHOTO_CONTENT_TYPES } from "../photos.constants";

export class PhotoResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ format: "uuid" })
  eventId: string;

  @ApiProperty({
    format: "uuid",
    nullable: true,
    type: String,
    description:
      "Who uploaded the photo; null once that account has been deleted and the photo was kept for the event.",
  })
  addedById: string | null;

  @ApiProperty({ maxLength: STRING_LIMITS.LONG, description: "Presigned S3 GET URL, valid for a short period" })
  url: string;

  @ApiProperty({
    maxLength: STRING_LIMITS.LONG,
    description:
      "Presigned WebP thumbnail URL. May return 404 until asynchronous generation completes, or for older/unsupported uploads. Show a placeholder rather than fetching the original automatically.",
  })
  thumbnailUrl: string;

  @ApiProperty({
    maxLength: STRING_LIMITS.LONG,
    nullable: true,
    type: String,
    description:
      "Presigned URL of a JPEG at most 2048 px on its long edge, to show the photo on a screen; `url` stays the original. Null for a photo that never gets one; every format does at present. May return 404 like `thumbnailUrl`: show the original then.",
  })
  displayUrl: string | null;

  @ApiProperty({ enum: ALLOWED_PHOTO_CONTENT_TYPES, example: "image/jpeg" })
  contentType: string;

  @ApiProperty()
  createdAt: Date;
}
