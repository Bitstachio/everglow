import { ApiProperty } from "@nestjs/swagger";
import { MetricsDayDto, MetricsRangeDto, PeriodTotalDto } from "./metrics-common.dto";

/** Added up over the galleries that closed in the range. */
export class EventTotalsDto {
  @ApiProperty({ type: PeriodTotalDto, description: "Galleries that closed. One that never opened isn't counted." })
  closed: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto, description: "Those with photos from at least `liveContributors` people." })
  live: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto, description: "Their members when they closed, without the organizers." })
  guests: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto, description: "Their photos when they closed." })
  photos: PeriodTotalDto;
}

/** How far the galleries that closed had come. Each step also passed the ones before it. */
export class EventStepsDto {
  @ApiProperty({ type: "integer" })
  closed: number;

  @ApiProperty({ type: "integer", description: "More than one member." })
  hadGuest: number;

  @ApiProperty({ type: "integer" })
  fiveOrMoreMembers: number;

  @ApiProperty({
    type: "integer",
    description: "Can be lower than `totals.live`: a gallery with fewer than five members can be live too.",
  })
  fiveOrMoreMembersAndLive: number;
}

export class LiveShareDto {
  @ApiProperty({ type: "integer" })
  galleries: number;

  @ApiProperty({ type: "integer", description: "How many of them were live." })
  live: number;
}

/**
 * When the first other member joined, against the day the gallery opened, both in the event's time zone. Only events
 * that still exist, so the three can add up to less than the galleries that closed.
 */
export class FirstGuestDto {
  @ApiProperty({ type: LiveShareDto })
  dayBeforeOrEarlier: LiveShareDto;

  @ApiProperty({ type: LiveShareDto })
  onTheDay: LiveShareDto;

  @ApiProperty({ type: LiveShareDto })
  afterOrNever: LiveShareDto;
}

/** On which of its days the photos of a gallery came, for the galleries of one length. */
export class PhotoArrivalDto {
  @ApiProperty({ type: "integer", example: 14 })
  galleryDays: number;

  @ApiProperty({ type: "integer" })
  galleries: number;

  @ApiProperty({ type: "integer" })
  photos: number;

  @ApiProperty({ type: "integer", isArray: true, description: "Photos per day, the day the gallery opened first." })
  byDay: number[];
}

export class GalleriesBySizeDto {
  @ApiProperty({ type: "integer", description: "Fewest members. 0 in the first, for a gallery everybody left." })
  from: number;

  @ApiProperty({ type: "integer", nullable: true, description: "Most members, included. Null for no upper end." })
  to: number | null;

  @ApiProperty({ type: "integer" })
  galleries: number;
}

/** The galleries that are open right now, whatever the range. */
export class OpenGalleriesDto {
  @ApiProperty({
    type: "integer",
    nullable: true,
    description: "Members an event may have on the plan new events get. Null for no limit.",
  })
  memberLimit: number | null;

  @ApiProperty({ type: [GalleriesBySizeDto], description: "Those with room for more members." })
  bySize: GalleriesBySizeDto[];

  @ApiProperty({ type: "integer", description: "Those at the member limit of their own plan. In no size above." })
  full: number;
}

export class EventDayDto extends MetricsDayDto {
  @ApiProperty({ type: "integer", nullable: true })
  closed: number | null;

  @ApiProperty({ type: "integer", nullable: true })
  live: number | null;
}

/** Whether events turn into shared albums, told by the galleries that closed in the range. */
export class EventMetricsResponseDto {
  @ApiProperty({ type: MetricsRangeDto })
  range: MetricsRangeDto;

  @ApiProperty({ type: "integer", description: "From how many people a gallery needs photos to count as live." })
  liveContributors: number;

  @ApiProperty({ type: EventTotalsDto })
  totals: EventTotalsDto;

  @ApiProperty({ type: EventStepsDto })
  steps: EventStepsDto;

  @ApiProperty({ type: FirstGuestDto })
  firstGuest: FirstGuestDto;

  @ApiProperty({
    type: [PhotoArrivalDto],
    description:
      "One per gallery length, shortest first. Without galleries that were closed early, that got days back after a " +
      "suspension, or whose event is deleted.",
  })
  photoArrival: PhotoArrivalDto[];

  @ApiProperty({ type: OpenGalleriesDto })
  openGalleries: OpenGalleriesDto;

  @ApiProperty({ type: [EventDayDto], description: "Every day of the range, oldest first." })
  days: EventDayDto[];
}
