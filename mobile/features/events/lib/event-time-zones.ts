import { isKnownTimeZone } from "@/lib/time-zone";

/**
 * Where an event can be: Canada and the United States from east to west, then
 * larger cities elsewhere. A written list, because the app's JavaScript engine
 * cannot list the zones it knows, and nobody wants to read all 400.
 */
const TIME_ZONES = [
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
] as const;

/** The zones to choose from: the event's own and the phone's first, whether or not they are on the list. */
export const eventTimeZones = (current: string, phone: string): string[] =>
  [...new Set([current, phone, ...TIME_ZONES])].filter((zone) => zone === current || isKnownTimeZone(zone));
