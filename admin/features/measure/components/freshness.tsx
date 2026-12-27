import { LoadedAt } from "@/components/ui/loaded-at";
import type { DayStatus, Range } from "@/features/measure/api";
import { shortDay } from "@/features/measure/period";
import { inWords, notCounted } from "@/features/measure/words";
import { serverNow } from "@/lib/time";

type Counted = { range: Range; days: { day: string; status: DayStatus }[] };

/** "Counted up to Dec 20", or how much is there while counting is new. */
export const countedWords = ({ range, days }: Counted) => {
  const last = days.findLast(({ status }) => status !== "MISSING" && status !== "BEFORE_COLLECTION");
  if (!last) return inWords(notCounted(range));
  // Numbers from before counting started won't come any more. A day that was missed still can.
  const isNew = range.collectedFrom !== null && range.collectedFrom > range.from;
  if (isNew) return `Not enough data yet: ${range.daysCounted} of ${range.days} days counted`;
  return `Counted up to ${shortDay(last.day)}`;
};

type FreshnessProps =
  | { /** Numbers that are counted every night. */ counted: Promise<Counted | null> }
  | { /** Numbers that are read on the spot. */ live: Promise<object | null> };

/** How new the numbers are: the last day in them, and when the page asked for them. Nothing when none came. */
export const Freshness = async (props: FreshnessProps) => {
  const numbers = "counted" in props ? await props.counted : null;
  if (!numbers && !("live" in props && (await props.live))) return null;
  return <LoadedAt now={serverNow()} covers={numbers ? countedWords(numbers) : undefined} />;
};
