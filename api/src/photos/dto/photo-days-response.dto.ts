import { ApiProperty } from "@nestjs/swagger";

export class PhotoDayResponseDto {
  @ApiProperty({ format: "date", example: "2026-12-05", description: "Calendar day (YYYY-MM-DD) in `timeZone`." })
  date: string;

  @ApiProperty({
    type: "integer",
    minimum: 1,
    example: 42,
    description:
      "Photos the caller's list has that day: what GET /events/:eventId/photos returns with the same addedById " +
      "and createdAfter / createdBefore at the start and end of the day in `timeZone`.",
  })
  count: number;
}

export class PhotoDaysResponseDto {
  @ApiProperty({ example: "America/Toronto", description: "IANA time zone the days are calendar days in." })
  timeZone: string;

  @ApiProperty({
    type: [PhotoDayResponseDto],
    description: "Days with at least one photo, newest first. Empty when the caller's list is empty.",
  })
  days: PhotoDayResponseDto[];
}
