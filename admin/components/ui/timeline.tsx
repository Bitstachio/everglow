import Link from "next/link";
import type { ReactNode } from "react";
import { DateTime, TimeAgo } from "@/components/ui/time";

export type TimelineEntry = {
  at: string;
  /** In place of the exact time, such as a day in another time zone. */
  when?: ReactNode;
  title: string;
  /** What it was about. */
  href?: string;
  description?: ReactNode;
};

type TimelineProps = {
  entries: TimelineEntry[];
  /** For a narrow card, where a whole date has no room: says how long ago each one was, counted from this time. */
  agoFrom?: number;
};

/** What happened, in order. */
export const Timeline = ({ entries, agoFrom }: TimelineProps) => (
  <ol className="flex flex-col gap-4">
    {entries.map(({ at, when, title, href, description }, index) => (
      // The same thing can happen twice, also at the same time.
      <li key={`${at} ${title} ${index}`} className={`flex gap-x-4 gap-y-0.5 ${agoFrom ? "" : "flex-wrap"}`}>
        <span className={`flex-none text-[13px] text-gray-900 tabular-nums ${agoFrom ? "w-20" : "w-44"}`}>
          {when ?? (agoFrom ? <TimeAgo at={at} now={agoFrom} /> : <DateTime at={at} />)}
        </span>
        <div className={`flex min-w-0 flex-col gap-0.5 wrap-anywhere ${agoFrom ? "flex-1" : "flex-[1_1_220px]"}`}>
          {href ? (
            <Link href={href} prefetch={false} className="font-medium hover:underline">
              {title}
            </Link>
          ) : (
            <span className="font-medium">{title}</span>
          )}
          {description && <span className="text-[13px] leading-4.5 text-pretty text-gray-900">{description}</span>}
        </div>
      </li>
    ))}
  </ol>
);
