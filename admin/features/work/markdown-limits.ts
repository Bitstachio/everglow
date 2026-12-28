/**
 * The time a Markdown parser needs can grow with the square of what it is given, and while it runs the server answers
 * nobody. A few thousand characters can also become a page of many megabytes. These limits are far above anything a
 * person writes. Past them a text is shown as it was typed.
 */
const LIMITS = {
  /** What can be told from the text alone, before anything is done with it: 1 is the most for one text. */
  effort: 1,
  /** What the parser goes over again and again, counted while it does. `markdown-syntax.ts` says what costs how much. */
  work: 10_000_000,
  /** The characters that drawing adds to the page: elements, addresses and titles. The text itself is there anyway. */
  size: 2_000_000,
};

/** Takes from what is left, or throws when that isn't enough. */
export type Spend = (what: keyof typeof LIMITS, amount: number) => void;

/**
 * What the texts on a page may cost together, as many times as one text may. Twenty comments that each stay within the
 * limits are still twenty times the work. Call it for each text. The first ones get what they need.
 */
export const allowTexts = (count: number) => {
  const left = { effort: LIMITS.effort * count, work: LIMITS.work * count, size: LIMITS.size * count };
  return (): Spend => {
    const own = { ...LIMITS };
    return (what, amount) => {
      if (amount > Math.min(own[what], left[what])) throw new Error(`Drawing this text takes too much ${what}.`);
      own[what] -= amount;
      left[what] -= amount;
    };
  };
};

const MAX_MARKS = 3_000;
const MAX_LINES = 3_000;
const MAX_CELLS = 20_000;

/**
 * Each of these may open something that the parser then looks for the end of, or a list or a quote. An address becomes a
 * link that is many times longer. In "[a](https://…" and "<https://…" the brackets already count for it.
 */
const MARK = /[*_~[\]!<>`&@\\]|(?<!\]\(|<)https?:\/\/|[-+](?=\s|$)|\d[.)](?=\s|$)/gi;

const countOf = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

export const effortOf = (text: string) => {
  const lines = text.split(/\r\n?|\n/);
  // A short row of a table is filled up to the width of the first one, so a few characters can ask for many cells.
  const widest = lines.reduce((most, line) => Math.max(most, countOf(line, /\|/g)), 0);
  return Math.max(lines.length / MAX_LINES, (widest * lines.length) / MAX_CELLS, countOf(text, MARK) / MAX_MARKS);
};
