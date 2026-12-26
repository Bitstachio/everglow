/**
 * Reading invites (chapter 06). Pure helpers, shared by the scanner, the
 * paste slip and the invite.
 */

/** Every code the API makes, and has ever made, is a UUID. */
const CODE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** An invite link anywhere in a text: `/join?code=<code>`, or the older `/join/<code>` and `/invite/<code>`, on any host. */
const LINK_IN_TEXT = new RegExp(`/(?:join|invite)(?:/|/?\\?(?:[^#\\s]*&)?code=)(${CODE})`, "i");
const BARE_CODE = new RegExp(`^${CODE}$`, "i");

/**
 * The invite code in whatever was scanned or pasted: a link, a message with a
 * link in it, or the code alone. Null when there is no invite in it. The same
 * rule as the API's `extractInvitationToken` (api/src/events/events.invitation.ts);
 * both are tested with the same list.
 */
export const extractInvitationToken = (input: string): string | null => {
  const trimmed = input.trim();
  return LINK_IN_TEXT.exec(trimmed)?.[1] ?? (BARE_CODE.test(trimmed) ? trimmed : null);
};

/** The invite in the clipboard's text, without the message around it; null when there is none. */
export const findInvite = (text: string): string | null =>
  text.split(/\s+/).find((word) => extractInvitationToken(word) !== null) ?? null;

/** The code of a link that opened the app, whole or not: a damaged invite link still opens as an invite that isn't valid. */
const LINK_CODE = /\/(?:join|invite)\/?\?(?:[^#]*&)?code=([\w-]+)/i;

/** An invite link's path, on any host or the app's own scheme: `/join/<token>` or `/invite/<token>`. */
const INVITE_PATH = /^(?:[a-z][a-z\d+.-]*:\/\/[^/]*)?\/*(?:join|invite)\/([^/?#]+)\/?(?:[?#].*)?$/i;

/** Longer than any link we make. Expo Router's time grows with the square of a link's length. */
const MAX_LINK_LENGTH = 2048;

/**
 * Where a link that opened the app should land: the invite for an invite
 * link (`everglowmobile://join/k8Qm2`, `…/invite/k8Qm2`, or a web link once
 * EV-140 routes one here), Home for one that is too long to be ours,
 * unchanged for anything else.
 */
export const routeForIncomingLink = (path: string): string => {
  const token = LINK_CODE.exec(path.trim())?.[1] ?? INVITE_PATH.exec(path.trim())?.[1];
  const route = token ? `/join/${token}` : path;
  return route.length > MAX_LINK_LENGTH ? "/" : route;
};

/** "Sam" from "Sam Rivera": the invite names the organizer the way friends would. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;
