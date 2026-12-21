import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from "class-validator";
import { ALLOWED_PHOTO_CONTENT_TYPES, MAX_PHOTO_SIZE_BYTES, MAX_UPLOAD_BATCH_SIZE } from "../photos.constants";

export class UploadFileDto {
  @ApiProperty({ enum: ALLOWED_PHOTO_CONTENT_TYPES, example: "image/jpeg" })
  @IsIn(ALLOWED_PHOTO_CONTENT_TYPES)
  contentType: string;

  @ApiProperty({ minimum: 1, maximum: MAX_PHOTO_SIZE_BYTES, example: 1048576 })
  @IsInt()
  @Min(1)
  @Max(MAX_PHOTO_SIZE_BYTES)
  sizeBytes: number;

  @ApiPropertyOptional({
    format: "uuid",
    description:
      "Names this file, so the request is safe to send again when the answer was lost. Make a new UUID for each " +
      "file and repeat it with the same file: the answer is then the photo already reserved, not a second one. " +
      "409 UPLOAD_REQUEST_KEY_USED when it names another file, or a photo that is already in an event.",
  })
  // Postgres answers in lowercase, and a key is matched to its answer by text.
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.toLowerCase() : value))
  @IsOptional()
  @IsUUID()
  requestKey?: string;
}

export class CreateUploadUrlsDto {
  @ApiProperty({ type: [UploadFileDto], maxItems: MAX_UPLOAD_BATCH_SIZE })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_UPLOAD_BATCH_SIZE)
  @ArrayUnique((file: UploadFileDto | null) => file?.requestKey ?? file, {
    message: "each file must have its own requestKey",
  })
  @ValidateNested({ each: true })
  @Type(() => UploadFileDto)
  files: UploadFileDto[];
}
