/**
 * What an account may do whatever its events' plans are. Everyone is on FREE
 * until a host subscription exists; it is the seam that subscription plugs
 * into (EventPlanService.accountPlanFor).
 */
export const ACCOUNT_PLANS = {
  FREE: "FREE",
} as const;

export type AccountPlan = (typeof ACCOUNT_PLANS)[keyof typeof ACCOUNT_PLANS];

export interface AccountPlanLimits {
  /** Events the account created that haven't closed, upcoming ones included; null for no limit. Joining never counts. */
  maxActiveEvents: number | null;
}

export const ACCOUNT_PLAN_LIMITS: Record<AccountPlan, AccountPlanLimits> = {
  FREE: { maxActiveEvents: 2 },
};

/** Whether an event's gallery takes photos yet, or still; see galleryStateOf. */
export const GALLERY_STATES = {
  UPCOMING: "UPCOMING",
  OPEN: "OPEN",
  CLOSED: "CLOSED",
} as const;

export type GalleryState = (typeof GALLERY_STATES)[keyof typeof GALLERY_STATES];

export type { GallerySchedule } from "./gallery-schedule";
export { gallerySchedule } from "./gallery-schedule";

/**
 * UPCOMING until the gallery opens. CLOSED once the close job has run, or once
 * the close time has passed: the job runs hourly, and a gallery must not take
 * photos in the gap.
 */
export const galleryStateOf = (
  event: { galleryOpensAt: Date; galleryClosesAt: Date | null; galleryClosedAt: Date | null },
  now: Date = new Date(),
): GalleryState => {
  if (event.galleryClosedAt) return GALLERY_STATES.CLOSED;
  if (event.galleryClosesAt && event.galleryClosesAt.getTime() <= now.getTime()) return GALLERY_STATES.CLOSED;
  if (event.galleryOpensAt.getTime() > now.getTime()) return GALLERY_STATES.UPCOMING;
  return GALLERY_STATES.OPEN;
};
