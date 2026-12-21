import { clockFields, isKnownTimeZone } from "@/lib/time-zone";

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

/** Old names some phones still report, for zones now called otherwise. */
const RENAMED: Record<string, string | undefined> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Europe/Kiev": "Europe/Kyiv",
  "America/Godthab": "America/Nuuk",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Pacific/Enderbury": "Pacific/Kanton",
  "US/Pacific": "America/Los_Angeles",
  "US/Mountain": "America/Denver",
  "US/Central": "America/Chicago",
  "US/Eastern": "America/New_York",
  "Canada/Pacific": "America/Vancouver",
  "Canada/Mountain": "America/Edmonton",
  "Canada/Central": "America/Winnipeg",
  "Canada/Eastern": "America/Toronto",
  "Canada/Atlantic": "America/Halifax",
  "Canada/Newfoundland": "America/St_Johns",
};

/** The zone's current name, when the phone knows it. */
const currentName = (zone: string): string => {
  const renamed = RENAMED[zone];
  return renamed && isKnownTimeZone(renamed) ? renamed : zone;
};

/**
 * The places to choose from, each once. The event's own and the phone's come
 * first, whether or not they are on a list. The phone's is offered under its
 * current name; the event's stays as it is saved.
 */
export const eventTimeZones = (current: string, phone: string) => {
  const phoneZone = currentName(phone);
  const first = [current, ...(currentName(current) !== phoneZone && isKnownTimeZone(phoneZone) ? [phoneZone] : [])];
  const taken = new Set(first.map(currentName));
  const rest = (zones: string[]) => zones.filter((zone) => !taken.has(currentName(zone)) && isKnownTimeZone(zone));
  return { first, northAmerica: rest(NORTH_AMERICA), elsewhere: rest(ELSEWHERE) };
};

/** Whether the calendar day `date` (YYYY-MM-DD) has begun in `timeZone` at `now`. */
export const dayHasBegun = (date: string, timeZone: string, now: Date): boolean => {
  const { year, month, day } = clockFields(now, timeZone);
  const today = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return today >= date;
};
