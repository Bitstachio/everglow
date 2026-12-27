import { formatShare, formatValue, type ValueFormat } from "@/components/charts/format";
import type { Range, Total } from "@/features/measure/api";
import { isWeekend, longDay, shortDay } from "@/features/measure/period";

const DAY_MS = 86_400_000;

/** "in the last 30 days", or on which part of them when some weren't counted. */
export const inPeriod = ({ days, daysCounted, collectedFrom, to }: Range) => {
  // The charts by week ask for whole weeks, and nobody counts 84 days.
  if (daysCounted >= days) return `in the last ${days > 30 && days % 7 === 0 ? `${days / 7} weeks` : `${days} days`}`;
  if (collectedFrom === null) return "so far";
  const sinceStart = (Date.parse(to) - Date.parse(collectedFrom)) / DAY_MS + 1;
  // Nothing is missing, it only started later.
  if (daysCounted === sinceStart) return `since counting started on ${shortDay(collectedFrom)}`;
  return `on the ${daysCounted} of ${days} days that ${daysCounted === 1 ? "was" : "were"} counted`;
};

type Change = { text: string; tone: "good" | "bad" | "plain" };

type ChangeOptions = {
  /** Whether more of it is welcome. "neither" for numbers that only tell. */
  more: "good" | "bad" | "neither";
  /** A share of the number before, or how many more. */
  as?: "percent" | ValueFormat;
};

/** What an empty card says. */
export type EmptyText = { title: string; text: string; /** Counting failed. */ isBroken?: boolean };

/** The same with a few words that fit beside a dash. */
type Missing = EmptyText & { short: string };

type CountedRange = Pick<Range, "collectedFrom" | "to">;

/**
 * For numbers that are counted every night. Before the first night nothing is wrong. After it, a period without a
 * number means that counting failed. Neither is the same as a number that is 0.
 */
export const notCounted = ({ collectedFrom, to }: CountedRange): Missing =>
  collectedFrom === null || collectedFrom > to
    ? {
        short: "Not counted yet",
        title: "Nothing Counted Yet",
        text: "Each day is counted just after midnight in Toronto, so the first one shows up the morning after.",
      }
    : {
        short: "Not counted",
        title: "None of These Days Was Counted",
        text: "Each day is counted just after midnight in Toronto, and that didn’t happen for any of these.",
        isBroken: true,
      };

/** The title inside a sentence: "None of these days was counted". */
export const inWords = ({ title }: EmptyText) => title.charAt(0) + title.slice(1).toLowerCase();

/** For how things stood at the end of a day, which nobody can count later. The rest of such a day can be there. */
export const notMeasured = (range: CountedRange): Missing => {
  const missing = notCounted(range);
  if (!missing.isBroken) return missing;
  return {
    short: "Not measured",
    title: "Not Measured on These Days",
    text: "This is measured just after midnight in Toronto, and that didn’t happen on these days.",
    isBroken: true,
  };
};

/** Written with a real minus sign, which is as wide as the plus. */
const signed = (value: number, text: string) => `${value > 0 ? "+" : "−"}${text}`;

/** Null when it says less than the number itself: nothing is a percentage of zero, and "<0.1%" is only a limit. */
const percentOf = (part: number, whole: number) => {
  const text = whole === 0 ? "<" : formatShare(part / whole);
  return /[<>]/.test(text) ? null : text;
};

/** "+14%" against the same number of days before. Undefined when Everglow can't compare the two. */
export const changeOf = ({ value, previous }: Total, { more, as = "percent" }: ChangeOptions): Change | undefined => {
  if (value === null || previous === null) return undefined;
  // Two numbers that look the same on the screen can't be said to differ.
  const unit = as === "percent" ? "count" : as;
  if (formatValue(value, unit) === formatValue(previous, unit)) return { text: "No change", tone: "plain" };

  const difference = value - previous;
  const amount = formatValue(Math.abs(difference), unit);
  const text = as === "percent" ? (percentOf(Math.abs(difference), previous) ?? amount) : amount;
  if (more === "neither") return { text: signed(difference, text), tone: "plain" };
  return { text: signed(difference, text), tone: difference > 0 === (more === "good") ? "good" : "bad" };
};

/** Under two weeks a pattern can be chance. */
const DAYS_FOR_A_PATTERN = 14;

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** One sentence on what stands out in a chart of days, or why nothing can yet. */
export const standsOut = (days: { day: string; value: number | null }[]) => {
  const counted = days.flatMap(({ day, value }) => (value === null ? [] : [{ day, value }]));
  if (counted.length < DAYS_FOR_A_PATTERN) return "That’s too few days to see a pattern.";

  const weekend = average(counted.filter(({ day }) => isWeekend(day)).map(({ value }) => value));
  const weekday = average(counted.filter(({ day }) => !isWeekend(day)).map(({ value }) => value));
  if (weekday > 0 && weekend / weekday >= 1.25) {
    const times = weekend / weekday;
    if (times >= 1.75)
      return `Weekends run about ${times < 2.5 ? "twice" : `${Math.round(times)} times`} as high as weekdays.`;
    return `Weekends run about ${formatValue(times - 1, "percent")} higher than weekdays.`;
  }

  const most = Math.max(...counted.map(({ value }) => value));
  if (most === 0) return "";
  const busiest = counted.filter(({ value }) => value === most);
  return busiest.length === 1
    ? `The busiest day was ${longDay(busiest[0]!.day)}, with ${formatValue(most)}.`
    : `The most in one day was ${formatValue(most)}.`;
};

/** Null when there is nothing to take a share of, which isn't 0%. */
export const share = (part: number | null, whole: number | null) =>
  part === null || whole === null || whole === 0 ? null : part / whole;

const numberIn = (text: string) => Number.parseFloat(text.replace(/[<>]/, ""));

/** "+5 pts" between two shares. */
export const pointsBetween = (now: number | null, before: number | null, more: "good" | "bad"): Change | undefined => {
  if (now === null || before === null) return undefined;
  // From the shares as they are printed, so it agrees with what is on the screen.
  const [printedNow, printedBefore] = [formatShare(now), formatShare(before)];
  if (printedNow === printedBefore) return { text: "No change", tone: "plain" };
  const points = Number((numberIn(printedNow) - numberIn(printedBefore)).toFixed(1));
  if (Math.abs(now - before) < 0.001 || points === 0) return { text: "Under 0.1 pts", tone: "plain" };
  const text = signed(points, `${Math.abs(points)} ${Math.abs(points) === 1 ? "pt" : "pts"}`);
  return { text, tone: points > 0 === (more === "good") ? "good" : "bad" };
};

/** With fewer than this, one party would decide what the numbers say. */
export const LEAST_PEOPLE = 50;
export const LEAST_GALLERIES = 20;

/** For the steps that StepBars marks. */
export const boldWords = (steps: number[]) =>
  ["", "The step in bold loses the most."][steps.length] ?? "The steps in bold lose the most, all equally many.";

/** "3 days", "3 days and 7 days", "3 days, 7 days and 14 days". */
export const listOf = (names: string[]) =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** "1 gallery", "204 galleries". */
export const countOf = (count: number, one: string, many: string) =>
  `${formatValue(count)} ${count === 1 ? one : many}`;

/** Everglow rounds a median to whole minutes, and no report was ever closed in no time at all. */
export const medianWords = (minutes: number) => (minutes === 0 ? "<1m" : formatValue(minutes * 60, "duration"));
