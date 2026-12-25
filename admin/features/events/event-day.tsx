import { formatDate } from "@/lib/time";

type EventDayProps = {
  at: string;
  /** The event's own zone, as the API sent it. */
  timeZone: string;
};

/** Node.js can be older than the list of zones that Everglow's phones use. */
const isKnown = (timeZone: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
};

/** The same day, for a sentence. */
export const formatEventDay = (at: string, timeZone: string) =>
  formatDate(Date.parse(at), { style: "date", timeZone: isKnown(timeZone) ? timeZone : "UTC" });

/** A day of an event. Its days follow its own time zone, so they are the same for everyone who looks. */
export const EventDay = ({ at, timeZone }: EventDayProps) => <time dateTime={at}>{formatEventDay(at, timeZone)}</time>;
