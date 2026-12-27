import type { EventDetail } from "@/lib/api/events";

type RestoredGallery =
  | { state: "NEVER_CLOSES" }
  /** It had closed before the suspension, or an organizer closed it early, so it gets no days back. */
  | { state: "STAYS_CLOSED"; closedAt: string }
  | { state: "CLOSES"; closesAt: string; getsDaysBack: boolean; opensAgain: boolean };

/** What becomes of a suspended event's gallery if a moderator restores the event now. */
export const restoredGalleryOf = (
  { galleryClosesAtOnceRestored: closesAt, galleryClosesAt, galleryState }: EventDetail,
  now: number,
): RestoredGallery => {
  if (closesAt === null) return { state: "NEVER_CLOSES" };
  if (Date.parse(closesAt) <= now) return { state: "STAYS_CLOSED", closedAt: closesAt };
  return {
    state: "CLOSES",
    closesAt,
    getsDaysBack: closesAt !== galleryClosesAt,
    opensAgain: galleryState === "CLOSED",
  };
};
