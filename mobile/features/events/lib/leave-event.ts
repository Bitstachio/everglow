import type { EventParticipantResponseDto } from "../types";
import type { MemberRole } from "./event-page";
import type { UploadItem } from "./upload-queue";

/**
 * How many photos someone added, as the people list counts them. Null when
 * nobody can say: the list hasn't loaded, or its last reload failed, so what is
 * there may be old. Unknown is not none.
 */
export const knownPhotoCount = (
  list: { data: EventParticipantResponseDto[] | undefined; isError: boolean },
  userId: string | undefined,
): number | null => (list.isError ? null : (list.data?.find((person) => person.userId === userId)?.photoCount ?? null));

/**
 * Whether a photo in the queue is in the event, or may be without this phone
 * knowing yet. One with a photo id may have been confirmed by a request whose
 * answer was lost, also when a second try was refused; one without, that waits or failed, was never sent.
 */
export const mayBeInEvent = ({ status, minted }: Pick<UploadItem, "status" | "minted">): boolean => {
  if (status.kind === "uploaded" || status.kind === "inEvent" || status.kind === "sending") return true;
  const answerLost =
    status.kind === "waiting" ||
    (status.kind === "failed" && ["connection", "interrupted", "refused"].includes(status.reason));
  return minted !== undefined && answerLost;
};

/**
 * Whether leaving asks what happens to your photos: not with none, and not on a
 * closed event, whose photos are already gone. It asks when the count is unknown.
 */
export const asksAboutPhotos = (photoCount: number | null, closed: boolean) => !closed && photoCount !== 0;

/**
 * What the roll menu does with Leave for the caller.
 * - `ready`: open the leave slip (and the leave call can succeed).
 * - `needOrganizer`: last organizer with other members — explain, then People.
 * - `hidden`: last organizer alone — nowhere to hand over; End or Delete instead.
 *
 * The API refuses `LAST_ORGANIZER` either blocked case; the menu stays honest.
 * Until the people list has loaded nobody knows who else organizes: then it's
 * `ready`, and the API has the last word.
 */
export type LeaveMenuState = "ready" | "needOrganizer" | "hidden";

export const leaveMenuState = ({
  role,
  organizerCount,
  memberCount,
}: {
  role: MemberRole;
  /** Organizers on the people list. None: it hasn't loaded, since the caller is one. */
  organizerCount: number;
  /** Everyone in the event, organizers included. */
  memberCount: number;
}): LeaveMenuState => {
  if (role !== "organizer") return "ready";
  if (memberCount === 1) return "hidden";
  return organizerCount === 1 ? "needOrganizer" : "ready";
};
