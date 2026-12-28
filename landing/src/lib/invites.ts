const API_URL = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, "") ?? "";

export const APP_STORE_URL = process.env.NEXT_PUBLIC_APP_STORE_URL?.trim() ?? "";
export const PLAY_STORE_URL = process.env.NEXT_PUBLIC_PLAY_STORE_URL?.trim() ?? "";

/** What the API says about an invite to someone who isn't signed in. */
export type Invite = {
  title: string;
  description: string | null;
  /** Calendar day, YYYY-MM-DD. */
  date: string;
  hostName: string | null;
  galleryState: "UPCOMING" | "OPEN" | "CLOSED";
};

export type InviteResult =
  | { kind: "found"; invite: Invite }
  /** Reset, deleted, held by Everglow, or never existed: the API doesn't say which. */
  | { kind: "gone" }
  /** No API configured, offline, or an error: the invite may still be fine, so the app can still open it. */
  | { kind: "unknown" };

/** The token in `/join?code=<token>`, or in the older `/join/<token>`; null on any other address. */
export const inviteTokenFromAddress = ({ pathname, search }: { pathname: string; search: string }): string | null => {
  const [, older] = /^\/join(?:\/([^/]+))?\/?$/.exec(pathname) ?? [null, null];
  if (older) return older;
  if (!/^\/join\/?$/.test(pathname)) return null;
  const code = new URLSearchParams(search).get("code");
  return code ? encodeURIComponent(code) : null;
};

/**
 * The invite in the app's own scheme. A link to this same site would stay in
 * the browser, so the page can't use the https address to open the app.
 */
export const appInviteUrl = (token: string): string => `everglowmobile://join/${token}`;

export const fetchInvite = async (token: string, signal?: AbortSignal): Promise<InviteResult> => {
  if (!API_URL) return { kind: "unknown" };
  try {
    const response = await fetch(`${API_URL}/api/v2/events/invites/${token}/public`, { signal });
    if (response.status === 404) return { kind: "gone" };
    if (!response.ok) return { kind: "unknown" };
    const body = (await response.json()) as { data: Invite };
    return { kind: "found", invite: body.data };
  } catch {
    return { kind: "unknown" };
  }
};

/** "Sat, 7 Nov 2026". Read as UTC, so the day never shifts with the reader's timezone. */
export const formatInviteDate = (date: string, locale: string): string => {
  const parts = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).formatToParts(new Date(`${date}T00:00:00Z`));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("weekday")}, ${part("day")} ${part("month")} ${part("year")}`;
};
