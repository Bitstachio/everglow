import type { MemberRole } from "./event-page";

/**
 * Whether leaving asks what happens to your frames: not with none, and not on a
 * closed event, whose photos are already gone.
 */
export const asksAboutPhotos = (frameCount: number, closed: boolean) => !closed && frameCount > 0;

/**
 * What the roll menu does with Leave for the caller.
 * - `ready`: open the leave slip (and the leave call can succeed).
 * - `needOrganizer`: last organizer with other members — explain, then People.
 * - `hidden`: last organizer alone — nowhere to hand over; End or Delete instead.
 *
 * The API refuses `LAST_ORGANIZER` either blocked case; the menu stays honest.
 */
export type LeaveMenuState = "ready" | "needOrganizer" | "hidden";

export const leaveMenuState = ({
  role,
  organizerCount,
  memberCount,
}: {
  role: MemberRole;
  /** Organizers known on the roll call. */
  organizerCount: number;
  /** Everyone on the roll call, organizers included. */
  memberCount: number;
}): LeaveMenuState => {
  if (role !== "organizer") return "ready";
  // The caller is an organizer; an empty list still means at least them.
  const organizers = Math.max(organizerCount, 1);
  if (organizers > 1) return "ready";
  const members = Math.max(memberCount, 1);
  return members <= 1 ? "hidden" : "needOrganizer";
};
