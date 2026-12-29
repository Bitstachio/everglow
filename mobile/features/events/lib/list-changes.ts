/**
 * The requests that leave every list of photos as it is, except for photos that
 * are added. Any other one may take photos out of a list, so an action that is
 * new and not named here costs a saved list, never leaves an old one.
 */
const KEEPS_LISTS = [
  // The person's own account. Blocking (`/users/me/blocks`) and deleting it aren't here.
  /^patch \/users\/me$/,
  /^\w+ \/users\/me\/(onboarding|avatar(\/upload-url)?|password-change-ticket|devices(\/[^/]+)?)$/,
  /^post \/events(\/join)?$/,
  // The event's own details, cover and invites.
  /^patch \/events\/[^/]+$/,
  /^\w+ \/events\/[^/]+\/cover(\/upload-url)?$/,
  /^post \/events\/[^/]+\/(regenerate-url|invites\/[^/]+\/regenerate)$/,
  // Adding photos.
  /^post \/events\/[^/]+\/photos\/(upload-urls|confirm)$/,
  // Someone else's role. The person's own comes with the event.
  /^put \/events\/[^/]+\/participants\/[^/]+\/access$/,
];

/**
 * Which events' photo lists a change (`lib/api/changes.ts`) may have made
 * wrong. `eventOf` finds a photo's event; "all" when it can't be told.
 */
export const listsChangedBy = (
  request: string,
  eventOf: (photoId: string) => string | undefined,
): { eventId: string } | "all" | "none" => {
  if (KEEPS_LISTS.some((kept) => kept.test(request))) return "none";
  const [, kind, id] = /^\w+ \/(events|photos)\/([^/]+)/.exec(request) ?? [];
  if (!kind || !id) return "all";
  const eventId = kind === "events" ? decodeURIComponent(id) : eventOf(decodeURIComponent(id));
  return eventId ? { eventId } : "all";
};
