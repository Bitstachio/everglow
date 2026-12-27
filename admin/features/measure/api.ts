import "server-only";
import { cache } from "react";
import { z } from "zod";
import { ApiError } from "@/lib/api/api-error";
import { apiGet } from "@/lib/api/client";
import type {
  MetricsControllerAppHealthData as GetAppHealth,
  MetricsControllerEventsData as GetEventNumbers,
  MetricsControllerGrowthData as GetGrowth,
  MetricsControllerOverviewData as GetOverview,
  MetricsControllerPlansData as GetPlans,
  MetricsControllerSafetyData as GetSafetyNumbers,
} from "@/lib/api/generated";
import {
  zAppHealthResponseDto,
  zClosedGalleriesDto,
  zEventDayDto,
  zEventMetricsResponseDto,
  zGrowthMetricsResponseDto,
  zJobHealthDto,
  zJobStatus,
  zMetricsDayStatus,
  zOverviewDayDto,
  zOverviewMetricsResponseDto,
  zPlanDayDto,
  zPlanMetricsResponseDto,
  zReportsByReasonDto,
  zSafetyDayDto,
  zSafetyMetricsResponseDto,
  zStandingDto,
  zStorageBySizeDto,
  zStoredDto,
} from "@/lib/api/generated/zod.gen";
import { orUnknown } from "@/lib/api/or-unknown";
import { apiPath } from "@/lib/api/path";

/** The days that numbers are about. */
export type Range = {
  from: string;
  to: string;
  days: number;
  /** The first day these numbers were ever recorded. */
  collectedFrom: string | null;
  /** How many of the days have a count. */
  daysCounted: number;
};

/** UNKNOWN is a word that is newer than this dashboard. */
const dayStatus = { status: orUnknown(zMetricsDayStatus) };

export type DayStatus = z.infer<typeof dayStatus.status>;

/** `previous` covers as many days just before, and is null unless every day of both was counted. */
export type Total = {
  /** Null means nobody counted it. It is never the same as 0. */
  value: number | null;
  previous: number | null;
};

/** Null when Everglow didn't answer properly. One failing route must not take the rest of the page with it. */
const read = async <T>(answer: Promise<T>): Promise<T | null> => {
  try {
    return await answer;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    // An ApiError holds a code and a status, nothing personal.
    console.error(error.message);
    return null;
  }
};

/** Reads one of the routes with numbers. Cards on one page share a request, as long as they ask for the same days. */
export const rangeReader = <T>(url: string, schema: z.ZodType<T>) =>
  cache((from: string, to: string) => read(apiGet(apiPath({ url, query: { from, to } }), schema)));

/** Whole bytes, sent as text. A number holds them exactly up to 9 petabytes. */
const bytes = z.string().regex(/^\d+$/).transform(Number);

const standingSchema = zStandingDto.extend({ photoBytes: bytes });

const overviewSchema = zOverviewMetricsResponseDto.extend({
  standing: standingSchema.nullable(),
  standingBefore: standingSchema.nullable(),
  days: z.array(zOverviewDayDto.extend(dayStatus)),
});

/** Counted every night. `standing` is how things stood at the end of a day, not now. */
export const getOverview = rangeReader("/api/v2/admin/metrics/overview" satisfies GetOverview["url"], overviewSchema);

export type Overview = z.infer<typeof overviewSchema>;

/** Read from the accounts that still exist, so it has no gaps and also covers the days before counting started. */
export const getGrowth = rangeReader(
  "/api/v2/admin/metrics/growth" satisfies GetGrowth["url"],
  zGrowthMetricsResponseDto,
);

export type Growth = z.infer<typeof zGrowthMetricsResponseDto>;

const eventNumbersSchema = zEventMetricsResponseDto.extend({ days: z.array(zEventDayDto.extend(dayStatus)) });

/**
 * About galleries that closed in the range, from the summary kept when each closed. "Live" means photos from at least
 * `liveContributors` different people. `openGalleries` are right now, whatever the range.
 */
export const getEventNumbers = rangeReader(
  "/api/v2/admin/metrics/events" satisfies GetEventNumbers["url"],
  eventNumbersSchema,
);

export type EventNumbers = z.infer<typeof eventNumbersSchema>;

const storedSchema = zStoredDto.extend({ photoBytes: bytes });

const plansSchema = zPlanMetricsResponseDto.extend({
  storage: storedSchema.nullable(),
  storageBefore: storedSchema.nullable(),
  closedGalleries: zClosedGalleriesDto.extend({
    averageBytes: bytes.nullable(),
    medianBytes: bytes.nullable(),
    bySize: z.array(zStorageBySizeDto.extend({ averageBytes: bytes.nullable() })),
  }),
  days: z.array(zPlanDayDto.extend({ ...dayStatus, freedBytes: bytes.nullable(), photoBytes: bytes.nullable() })),
});

/** `refusals` counts requests that were refused, not people: trying five times counts as five. */
export const getPlans = rangeReader("/api/v2/admin/metrics/plans" satisfies GetPlans["url"], plansSchema);

export type Plans = z.infer<typeof plansSchema>;

const safetySchema = zSafetyMetricsResponseDto.extend({
  /** Everglow can add a reason before this dashboard knows its name. One new word must not empty the whole screen. */
  byReason: z.array(zReportsByReasonDto.extend({ reason: z.string() })),
  days: z.array(zSafetyDayDto.extend(dayStatus)),
});

/**
 * `open`, and `open` and `overdue` of `intimateImages`, are right now, whatever the range. `byReason` leaves out the
 * reports about the person looking, who may not know the reason: `aboutCaller` counts them.
 */
export const getSafetyNumbers = rangeReader(
  "/api/v2/admin/metrics/safety" satisfies GetSafetyNumbers["url"],
  safetySchema,
);

export type SafetyNumbers = z.infer<typeof safetySchema>;

const appHealthSchema = zAppHealthResponseDto.extend({
  jobs: z.array(zJobHealthDto.extend({ status: orUnknown(zJobStatus) })),
});

/**
 * How things are right now, so it takes no days. The jobs come worst first, and the notifications are those of the last
 * 24 hours, counted once for each phone. Each request wakes a sleeping database: don't ask on a timer.
 */
export const getAppHealth = cache(() =>
  read(apiGet("/api/v2/admin/metrics/app-health" satisfies GetAppHealth["url"], appHealthSchema)),
);

export type AppHealth = z.infer<typeof appHealthSchema>;
