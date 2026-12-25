import { describe, expect, it, vi } from "vitest";
import { formatShare, formatValue } from "@/components/charts/format";
import { worstSteps } from "@/components/charts/step-bars";
import { arrivalWords } from "@/features/measure/screens/event-quality";
import { inviteTrend } from "@/features/measure/screens/growth";
import { favoriteWords } from "@/features/measure/screens/plans";
import { highestWeek } from "@/features/measure/screens/safety";
import { changeOf, pointsBetween, standsOut } from "@/features/measure/words";

vi.mock("next/navigation", () => ({ useRouter: vi.fn(), usePathname: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiGet: vi.fn() }));

/**
 * What the sentences claim, read back out of them and held against random numbers. The single cases next to each
 * function show how a sentence reads; these look for numbers that make one untrue.
 */
const ROUNDS = 2_000;

/** The same numbers on every run, so a failure can be looked at. */
const randomFrom = (seed: number) => {
  let state = seed;
  const next = () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
  /** Small numbers are likely, because ties, zeros and single ones live there. */
  const count = (most = 10 ** Math.ceil(next() * 5)) => Math.floor(next() * (most + 1));
  const list = (length: number) => {
    const most = 10 ** Math.ceil(next() * 4);
    return Array.from({ length }, () => (next() < 0.3 ? 0 : count(most)));
  };
  return { next, count, list };
};

const always = (name: string, holds: (random: ReturnType<typeof randomFrom>) => void) =>
  it(name, () => {
    const random = randomFrom(20_261_223);
    for (let round = 0; round < ROUNDS; round += 1) holds(random);
  });

const add = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

/** The smallest and largest share that may print like this. */
const meantBy = (text: string): [number, number] => {
  if (text === "<0.1%") return [Number.MIN_VALUE, 0.001];
  if (text === ">99.9%") return [0.999, 1 - Number.EPSILON / 2];
  const percent = Number.parseFloat(text);
  if (percent === 0 || percent === 100) return [percent / 100, percent / 100];
  const half = text.includes(".") ? 0.05 : 0.5;
  return [(percent - half) / 100 - 1e-9, (percent + half) / 100 + 1e-9];
};

const expectShare = (text: string, share: number) => {
  const [least, most] = meantBy(text);
  expect(share, text).toBeGreaterThanOrEqual(least);
  expect(share, text).toBeLessThanOrEqual(most);
};

const SHARE = /[<>]?[\d.]+%/g;

describe("a printed number", () => {
  always("is 0% or 100% only when that is exact", ({ count }) => {
    const whole = count() + 1;
    const part = Math.min(count(), whole);
    expectShare(formatShare(part / whole), part / whole);
    expectShare(formatShare(part / whole, 1), part / whole);
  });

  always("is 0 only when nothing is there", ({ count }) => {
    const [part, whole] = [count(), count() + 1];
    expect(formatValue(part / whole, "decimal") === "0").toBe(part === 0);
  });
});

describe("a change", () => {
  always("is none only when both numbers print the same, and points the right way", ({ count }) => {
    const [value, previous] = [count(), count()];
    const text = changeOf({ value, previous }, { more: "good" })!.text;
    expect(text).toMatch(value === previous ? /^No change$/ : value > previous ? /^\+/ : /^−/);
    expect(text === "−100%").toBe(value === 0 && previous > 0);
    expect(text).not.toMatch(/^[+−]0%?$/);
  });

  always("between two shares agrees with how they print", ({ count }) => {
    const [first, second] = [count() + 1, count() + 1];
    const [now, before] = [Math.min(count(), first) / first, Math.min(count(), second) / second];
    const text = pointsBetween(now, before, "good")!.text;
    expect(text === "No change").toBe(formatShare(now) === formatShare(before));
    if (/^[+−]/.test(text)) expect(text.startsWith("+")).toBe(now > before);
  });
});

describe("the busiest", () => {
  /** From Mon, Dec 1, 2025 on. */
  const dayOf = (index: number) => new Date(Date.UTC(2025, 11, 1 + index)).toISOString().slice(0, 10);

  always("day is named only when no other had as many", ({ count, next }) => {
    const most = count(20);
    const days = Array.from({ length: 7 + count(30) }, (_, index) => ({
      day: dayOf(index),
      value: next() < 0.1 ? null : count(most),
    }));
    const values = days.flatMap(({ value }) => value ?? []);
    const words = standsOut(days);
    const top = Math.max(...values);
    const ties = values.filter((value) => value === top).length;

    if (values.length < 14) expect(words).toMatch(/too few days/);
    else if (words.startsWith("The busiest")) {
      expect(ties).toBe(1);
      expect(words.endsWith(`with ${top}.`)).toBe(true);
    } else if (words.startsWith("The most")) {
      expect(ties).toBeGreaterThan(1);
      expect(words).toBe(`The most in one day was ${top}.`);
    } else if (words === "") expect(top).toBe(0);
    else expect(words).toMatch(/^Weekends run/);
  });

  always("week is named only when no other had as many", ({ list }) => {
    const weeks = list(12).map((removed, index) => ({
      label: `Week ${index}`,
      name: "",
      values: { removed, dismissed: 0, open: 0, targetGone: index % 3 },
    }));
    const totals = weeks.map(({ values }) => add(Object.values(values)));
    const top = Math.max(...totals);
    const highest = weeks.filter((_, index) => totals[index] === top).map(({ label }) => label);
    const words = highestWeek(weeks);

    expect(words).toContain(formatValue(top));
    expect(/Week \d+/.exec(words)?.[0]).toBe(highest.length === 1 ? highest[0] : undefined);
  });

  always("length is named together with every other that was picked as often", ({ list, next }) => {
    const events = list(4);
    if (add(events) === 0) return;
    const lengths = [3, 7, 14, next() < 0.5 ? null : 30].map((days, index) => ({ days, events: events[index]! }));
    const top = Math.max(...events);
    const words = favoriteWords(lengths);
    for (const one of lengths)
      expect(new RegExp(one.days === null ? "never closing" : `\\b${one.days} days`, "i").test(words)).toBe(
        one.events === top,
      );
  });

  always("steps are those that lost the most, all of them", ({ list }) => {
    const steps = list(4)
      .toSorted((one, other) => other - one)
      .map((value) => ({ label: "", value }));
    const lost = steps.map(({ value }, index) => (index === 0 ? 0 : steps[index - 1]!.value - value));
    const most = Math.max(...lost);
    const others = lost.filter((_, index) => !worstSteps(steps).includes(index));
    expect(add(others)).toBe(add(lost) - worstSteps(steps).length * most);
    // With nothing lost no step is marked, and otherwise none that lost as much is left out.
    expect(others.includes(most)).toBe(most === 0);
  });
});

describe("when photos arrive", () => {
  always("is told with the shares of those days, and a reminder never comes too late", ({ list, count, next }) => {
    // Galleries have most of their photos early.
    const byDay = list(1 + count(13)).map((photos, index) => Math.round(photos / (1 + index * next() * 4)));
    const all = add(byDay);
    if (all === 0) return;
    const by = (day: number) => add(byDay.slice(0, day)) / all;
    const { howToRead, whatToDo } = arrivalWords(byDay, 40);
    const [first, second] = howToRead.match(SHARE) ?? [];

    if (first) expectShare(first, by(howToRead.includes("on the first day") ? 1 : 2));
    const day = Number(/by day (\d+)/.exec(howToRead)?.[1]);
    if (day) expectShare(second!, by(day));
    if (howToRead.includes("on the last one")) expectShare(second!, byDay.at(-1)! / all);

    if (!whatToDo) return;
    const until = Number(/by day (\d+)/.exec(whatToDo)?.[1]);
    expect(until).toBeLessThan(byDay.length);
    const [later] = whatToDo.match(SHARE) ?? ["0%"];
    expectShare(later, add(byDay.slice(until)) / all);
    expect(1 - by(until)).toBeLessThanOrEqual(0.1 + 1e-9);
  });
});

describe("the share of invited accounts", () => {
  always("is told for the weeks it names", ({ count }) => {
    const days = Array.from({ length: 84 }, () => {
      const all = count(9);
      const invited = Math.min(count(9), all);
      return { day: "2026-12-01", invited, created: all - invited, neither: 0 };
    });
    const shareOf = (part: typeof days) =>
      add(part.map(({ invited }) => invited)) / add(part.map(({ invited, created }) => invited + created));
    const shares = inviteTrend(days).match(SHARE)!;
    expectShare(shares[0]!, shareOf(days.slice(0, 28)));
    expectShare(shares.at(-1)!, shareOf(days.slice(-28)));
  });
});
