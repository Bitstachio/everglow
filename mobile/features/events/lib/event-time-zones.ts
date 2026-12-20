import { isKnownTimeZone } from "@/lib/time-zone";

// Written lists, because the app's JavaScript engine cannot list the zones it
// knows, and nobody wants to read all 400.

/** Canada and the United States, from east to west. */
const NORTH_AMERICA = [
  "America/St_Johns",
  "America/Halifax",
  "America/Toronto",
  "America/New_York",
  "America/Winnipeg",
  "America/Chicago",
  "America/Regina",
  "America/Edmonton",
  "America/Denver",
  "America/Phoenix",
  "America/Vancouver",
  "America/Los_Angeles",
  "America/Whitehorse",
  "America/Anchorage",
  "Pacific/Honolulu",
];

/** Larger cities elsewhere, by name. */
const ELSEWHERE = [
  "Europe/Amsterdam",
  "Europe/Athens",
  "Pacific/Auckland",
  "Asia/Bangkok",
  "Europe/Berlin",
  "America/Bogota",
  "America/Argentina/Buenos_Aires",
  "Africa/Cairo",
  "America/Cancun",
  "Asia/Dhaka",
  "Asia/Dubai",
  "Europe/Dublin",
  "Asia/Hong_Kong",
  "Europe/Istanbul",
  "America/Jamaica",
  "Africa/Johannesburg",
  "Asia/Karachi",
  "Asia/Kolkata",
  "Africa/Lagos",
  "Europe/Lisbon",
  "Europe/London",
  "Europe/Madrid",
  "Asia/Manila",
  "America/Mexico_City",
  "Europe/Paris",
  "Australia/Perth",
  "America/Puerto_Rico",
  "Europe/Rome",
  "America/Sao_Paulo",
  "Asia/Seoul",
  "Asia/Shanghai",
  "Asia/Singapore",
  "Australia/Sydney",
  "Asia/Tehran",
  "Asia/Tokyo",
];

/**
 * The places to choose from, each once. The event's own and the phone's come
 * first, whether or not they are on a list.
 */
export const eventTimeZones = (current: string, phone: string) => {
  const first = [...new Set([current, phone])].filter((zone) => zone === current || isKnownTimeZone(zone));
  const rest = (zones: string[]) => zones.filter((zone) => !first.includes(zone) && isKnownTimeZone(zone));
  return { first, northAmerica: rest(NORTH_AMERICA), elsewhere: rest(ELSEWHERE) };
};
