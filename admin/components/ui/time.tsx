"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import {
  type DateStyle,
  dayOf,
  endOfDay,
  formatAgo,
  formatDate,
  formatLeft,
  formatUntil,
  HOUR,
  MINUTE,
} from "@/lib/time";

/** Counts on from the server's time while the page stays open, so a deadline doesn't stand still on the screen. */
const useNow = (serverNow: number) => {
  const [now, setNow] = useState(serverNow);

  useEffect(() => {
    // Only the time that has passed comes from this computer, so it doesn't matter if its clock is wrong.
    const startedAt = Date.now();
    const tick = () => setNow(serverNow + Date.now() - startedAt);
    const timer = setInterval(tick, MINUTE / 2);
    // A sleeping computer runs no timers, so catch up when someone looks again.
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [serverNow]);

  return now;
};

type RelativeTimeProps = { /** The time in question, as the API sent it. */ at: string; now: number };

/** "39h ago". */
export const TimeAgo = ({ at, now }: RelativeTimeProps) => (
  <time dateTime={at}>{formatAgo(Date.parse(at), useNow(now))}</time>
);

/** "in 7 days". */
export const TimeUntil = ({ at, now }: RelativeTimeProps) => (
  <time dateTime={at}>{formatUntil(Date.parse(at), useNow(now))}</time>
);

type DeadlineProps = RelativeTimeProps & {
  /** What it means that it has passed, such as "Overdue". */ overdue: string;
};

/** "9h Left" or "3h Overdue", to start a sentence about a deadline. Its color is that of the text around it. */
export const DeadlineTitle = ({ at, now, overdue }: DeadlineProps) => {
  const current = useNow(now);
  const text = formatLeft(Date.parse(at), current);
  return <time dateTime={at}>{Date.parse(at) < current ? text.replace("over", overdue) : `${text} Left`}</time>;
};

/** "9h", in red when `urgent` says it matters more than the rest. Once it has passed, a label says so too. */
export const TimeLeft = ({ at, now, overdue, urgent = false }: DeadlineProps & { urgent?: boolean }) => {
  const current = useNow(now);
  const left = Date.parse(at) - current;
  const color = urgent || left < 0 ? "text-red-900" : left < 6 * HOUR ? "text-amber-900" : "";

  const time = (
    <time dateTime={at} className={`font-medium whitespace-nowrap tabular-nums ${color}`}>
      {formatLeft(Date.parse(at), current)}
    </time>
  );

  if (left >= 0) return time;
  return (
    <span className="inline-flex flex-col items-end gap-1.5">
      {time}
      <Badge tone="red">{overdue}</Badge>
    </span>
  );
};

const subscribeToNothing = () => () => {};

/** False on the server and until the page has started, which don't know the reader's time zone. */
const useIsBrowser = () =>
  useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );

/**
 * A date in the reader's own time zone. The server doesn't know it, so until the page has started this shows UTC and
 * says so: a legal deadline must never be read in the wrong zone. It stays on one line, or losing "UTC" would move what
 * is under it.
 */
export const DateTime = ({ at, style = "minute" }: { at: string; style?: DateStyle }) => {
  const isBrowser = useIsBrowser();
  const text = isBrowser
    ? formatDate(Date.parse(at), { style })
    : `${formatDate(Date.parse(at), { style, timeZone: "UTC" })} UTC`;

  return (
    <time dateTime={at} className="whitespace-nowrap">
      {text}
    </time>
  );
};

/**
 * When something ends, in the reader's own time zone: a day alone when it lasts through that day, or else the time too.
 * So nobody reads a day on which it is already gone, also when someone in another zone chose it.
 */
export const EndTime = ({ at }: { at: string }) => {
  const end = Date.parse(at);
  const isWholeDay = useIsBrowser() && endOfDay(dayOf(end)) === end;
  return <DateTime at={at} style={isWholeDay ? "date" : "minute"} />;
};
