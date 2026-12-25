import { ApiProperty } from "@nestjs/swagger";
import { MetricsDayDto, MetricsRangeDto, PeriodTotalDto } from "./metrics-common.dto";

/** What the free plan allows now, for the labels. */
export class PlanTermsDto {
  @ApiProperty({ type: "integer", nullable: true, description: "Active events per account. Null for no limit." })
  maxActiveEvents: number | null;

  @ApiProperty({ type: "integer", nullable: true, description: "Members per event. Null for no limit." })
  memberLimit: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: "3221225472",
    description: "Storage per gallery, in bytes as a decimal string. Null for no limit.",
  })
  storageLimitBytes: string | null;

  @ApiProperty({ type: "integer", isArray: true, description: "The gallery lengths a host can pick, shortest first." })
  galleryDayOptions: number[];
}

/**
 * How often the API refused a request for each limit. One person trying five
 * times counts five times, and whoever the app stopped before it sent anything
 * isn't counted (docs/usage-numbers.md).
 */
export class RefusalTotalsDto {
  @ApiProperty({ type: PeriodTotalDto })
  activeEvents: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto })
  eventMembers: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto })
  eventStorage: PeriodTotalDto;
}

/** How many different events the API refused a request in, over the range. Nothing says how many people. */
export class RefusedEventsDto {
  @ApiProperty({ type: "integer" })
  eventMembers: number;

  @ApiProperty({ type: "integer" })
  eventStorage: number;
}

/** What was stored at the end of one day. */
export class StoredDto {
  @ApiProperty({ type: String, format: "date" })
  day: string;

  @ApiProperty({ type: String, example: "286000000000", description: "Bytes of the photos' originals." })
  photoBytes: string;

  @ApiProperty({ type: "integer" })
  openEvents: number;
}

/** Bytes added up over the range, as decimal strings. */
export class PeriodBytesDto {
  @ApiProperty({ type: String, nullable: true, description: "Null when no day of the range was counted." })
  value: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The same over the days right before. Null unless every day of both periods was counted.",
  })
  previous: string | null;
}

export class GalleriesByShareDto {
  @ApiProperty({ type: "integer", description: "Percent of the gallery's own limit, included." })
  fromPercent: number;

  @ApiProperty({ type: "integer", nullable: true, description: "Not included. Null for no upper end." })
  toPercent: number | null;

  @ApiProperty({ type: "integer" })
  galleries: number;
}

export class StorageBySizeDto {
  @ApiProperty({ type: "integer", description: "Fewest members. 0 in the first, for a gallery everybody left." })
  from: number;

  @ApiProperty({ type: "integer", nullable: true, description: "Most members, included. Null for no upper end." })
  to: number | null;

  @ApiProperty({ type: "integer" })
  galleries: number;

  @ApiProperty({ type: String, nullable: true, description: "Bytes per gallery. Null when there are none." })
  averageBytes: string | null;
}

/** What the galleries that closed in the range held when they did. */
export class ClosedGalleriesDto {
  @ApiProperty({ type: "integer" })
  galleries: number;

  @ApiProperty({ type: String, nullable: true, description: "Null when no gallery closed." })
  averageBytes: string | null;

  @ApiProperty({ type: String, nullable: true, description: "Half of them held no more. Null when none closed." })
  medianBytes: string | null;

  @ApiProperty({ type: [GalleriesByShareDto], description: "How much of its limit each used, extra storage included." })
  byShareOfLimit: GalleriesByShareDto[];

  @ApiProperty({ type: "integer", description: "Those with no storage limit. In none of the shares." })
  withoutLimit: number;

  @ApiProperty({ type: [StorageBySizeDto] })
  bySize: StorageBySizeDto[];
}

export class GalleryLengthDto {
  @ApiProperty({ type: "integer", nullable: true, description: "Null for a gallery that never closes." })
  days: number | null;

  @ApiProperty({ type: "integer" })
  events: number;
}

export class PlanDayDto extends MetricsDayDto {
  @ApiProperty({ type: "integer", nullable: true })
  activeEvents: number | null;

  @ApiProperty({ type: "integer", nullable: true })
  eventMembers: number | null;

  @ApiProperty({ type: "integer", nullable: true })
  eventStorage: number | null;

  @ApiProperty({ type: String, nullable: true, description: "What the galleries that closed that day held, in bytes." })
  freedBytes: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "Stored at the end of the day, in bytes. Null when it wasn't measured, whatever the status.",
  })
  photoBytes: string | null;
}

/** Where the plan gets in the way, and what it costs to run. */
export class PlanMetricsResponseDto {
  @ApiProperty({ type: MetricsRangeDto })
  range: MetricsRangeDto;

  @ApiProperty({ type: PlanTermsDto })
  plan: PlanTermsDto;

  @ApiProperty({
    type: RefusalTotalsDto,
    description:
      "Requests the API refused, per limit. The app stops people before it sends one where it can, and they aren't in it: the " +
      "real numbers are higher, and which limit matters most can't be told by comparing the three.",
  })
  refusals: RefusalTotalsDto;

  @ApiProperty({ type: RefusedEventsDto })
  refusedEvents: RefusedEventsDto;

  @ApiProperty({
    type: StoredDto,
    nullable: true,
    description: "At the end of the latest measured day of the range. Null when none was measured.",
  })
  storage: StoredDto | null;

  @ApiProperty({
    type: StoredDto,
    nullable: true,
    description: "At the end of the day before the range. Null when that day wasn't measured.",
  })
  storageBefore: StoredDto | null;

  @ApiProperty({ type: PeriodBytesDto, description: "What the galleries that closed held." })
  freedBytes: PeriodBytesDto;

  @ApiProperty({ type: ClosedGalleriesDto })
  closedGalleries: ClosedGalleriesDto;

  @ApiProperty({
    type: [GalleryLengthDto],
    description:
      "Events made in the range that still exist, by the length picked. Counted from the events, so it also covers " +
      "days before `collectedFrom`. Every option of the plan is there.",
  })
  galleryLengths: GalleryLengthDto[];

  @ApiProperty({ type: [PlanDayDto], description: "Every day of the range, oldest first." })
  days: PlanDayDto[];
}
