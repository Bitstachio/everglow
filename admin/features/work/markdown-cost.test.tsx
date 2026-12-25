// @vitest-environment node
import { Session } from "node:inspector";
import { Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Mentions } from "@/features/work/markdown-plugins";

// A box asks the editor around the page for the newest text.
vi.mock("@/features/work/issue-editor", () => ({ useIssueEditor: () => ({ form: { description: "" } }) }));

// What the limits are checked against is what really happens: how many pieces of code run while a text is drawn, and
// how long the HTML is. Not how long it takes, which depends on what else the machine is doing.

/** About a third of a second on a slow machine. */
const MOST_STEPS = 50_000_000;
const MOST_HTML = 1_000_000;

const LONGEST = { description: 50_000, comment: 20_000 };

const mentions: Mentions = {
  members: [{ id: "00000000-0000-4000-8000-000000000002", kind: "PERSON", name: "Sam Reyes", handle: "sam.r" }],
  // As long as a title may be, of the character that takes up the most in HTML.
  issues: [{ key: "EV-412", title: '"'.repeat(200), status: "IN_REVIEW" }],
};

const session = new Session();

const stepsSinceLast = () => {
  let steps = 0;
  session.post("Profiler.takePreciseCoverage", (error, coverage) => {
    if (error) throw error;
    for (const { functions } of coverage.result)
      for (const { ranges } of functions) for (const { count } of ranges) steps += count;
  });
  return steps;
};

let tools: typeof import("@/features/work/markdown") & typeof import("@/features/work/markdown-limits");

beforeAll(async () => {
  session.connect();
  session.post("Profiler.enable");
  session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
  // Only what is loaded after this is counted.
  tools = { ...(await import("@/features/work/markdown")), ...(await import("@/features/work/markdown-limits")) };
  return () => session.disconnect();
}, 60_000);

/** Draws texts the way a page does, and says what that took. */
const costOf = (texts: string[], worth = 1) => {
  stepsSinceLast();
  const allow = tools.allowTexts(worth);
  const drawn = texts.map((text, at) => (
    <Fragment key={at}>{tools.drawMarkdown({ text, mentions, canTick: worth === 1 }, allow())}</Fragment>
  ));
  const html = renderToStaticMarkup(<>{drawn}</>).length;
  return { steps: stepsSinceLast(), html };
};

const expectCheap = (text: string) => {
  const { steps, html } = costOf([text]);
  console.log((steps / 1e6).toFixed(1), (html / 1e6).toFixed(2), JSON.stringify(text.slice(0, 40)));
  const what = JSON.stringify(text.slice(0, 200));
  expect(steps, what).toBeLessThan(MOST_STEPS);
  expect(html, what).toBeLessThan(MOST_HTML);
};

/** As much of a text as the limits that are checked before drawing let through. That is where the others must hold. */
const asMuchAsAllowed = (make: (times: number) => string, longest = LONGEST.description) => {
  let [low, high] = [1, longest];
  while (low < high) {
    const times = Math.ceil((low + high) / 2);
    const text = make(times);
    if (text.length <= longest && tools.effortOf(text) <= 1) low = times;
    else high = times - 1;
  }
  return make(low);
};

const words = "word ".repeat(12);

/** Each of these once kept the server busy for seconds, or ran it out of memory. Most are far over a limit. */
const hostile: [string, string][] = [
  ["quotes in quotes", ">".repeat(49_000)],
  ["lists in lists", `${"- ".repeat(24_000)}a`],
  ["numbered lists in lists", `${"1. ".repeat(16_000)}a`],
  ["ten lists in each other, many times", `${"- ".repeat(10)}a\n`.repeat(2_000)],
  ["emphasis that never closes", "*_a".repeat(16_000)],
  ["emphasis that closes the wrong way", "*a_ ".repeat(12_000)],
  ["pictures that never close", "![".repeat(24_000)],
  ["links that never close", "[a](".repeat(12_000)],
  ["a table of millions of cells", `${"|a".repeat(3_000)}\n${"|-".repeat(3_000)}\n${"|a\n".repeat(9_000)}`],
  ["headings under lines", "a\n-\n".repeat(12_000)],
  ["quotes after each other", "> a\n\n".repeat(9_000)],
  ["mentions", "@sam.r ".repeat(7_000)],
  ["an address with fifty thousand question marks", `http://a.b/${"?".repeat(49_980)}b`],
  ["an address with fifty thousand dots", `http://a.b/${".".repeat(49_980)}b`],
  ["an address with fifty thousand brackets", `http://a.b/${")".repeat(49_980)}b`],
  ["an address of nothing but closing marks", `http://a.b/${"?".repeat(49_980)}`],
  ["an address with brackets in brackets", `http://a.b/${"(".repeat(24_000)}${")".repeat(24_000)}`],
  ["thousands of short addresses", "http://a.b?! ".repeat(3_800)],
  ["the start of an address again and again", "http://".repeat(7_000)],
  ["addresses without a protocol", "www.a._".repeat(2_857)],
  ["a bracket before thousands of words", `[${"a ".repeat(24_990)}`],
  ["a bracket before thousands of h", `[${"h ".repeat(24_990)}`],
  ["lists in lists, and then empty lines", `${"- ".repeat(2_900)}a${"\n".repeat(2_900)}b`],
];

/** Each of these took a second or more, or made a page of many megabytes, or would have. */
const worst: [string, (times: number) => string][] = [
  ["lists that end inside another", (times) => "1. -\n".repeat(times)],
  ["lists in lists, with spaces after the marks", (times) => "1. - \n".repeat(times)],
  ["lines after a quote that may belong to it", (times) => `> ${"]\n".repeat(times)}`],
  ["lines after a list in a quote", (times) => `> - a\n${"b]\n    ".repeat(times)}`],
  ["comments that never end", (times) => `a ${`${words}<!--`.repeat(times)}`],
  ["code that never ends", (times) => `\\\`\`\`${words}`.repeat(times)],
  ["brackets that close nothing", (times) => `[^a]: b\n\n${"](\r:".repeat(times)}`],
  ["emphasis that closes the wrong way", (times) => "*a_ ".repeat(times)],
  ["issue keys", (times) => "EV-412 ".repeat(times)],
  ["mentions", (times) => "@sam.r ".repeat(times)],
  ["mentions in lists in lists", (times) => `${"- ".repeat(9)}${"EV-412 @sam.r\n    ".repeat(times)}`],
  ["one long address, used often", (times) => `[a]: https://a.b/${"x".repeat(45_000)}\n\n${"[a]".repeat(times)}`],
  ["pictures with one long address", (times) => `[a]: https://a.b/${"&".repeat(2_000)}\n\n${"![a]".repeat(times)}`],
  ["bare addresses", (times) => "https://a.b/? ".repeat(times)],
  ["boxes", (times) => "- [ ] a\n".repeat(times)],
  ["a table with short rows", (times) => `${"|a".repeat(100)}\n${"|-".repeat(100)}\n${"|a\n".repeat(times)}`],
];

// prettier-ignore
const pieces = [
  "-", "+", "*", "1.", "2)", ">", "- ", "1. ", "> ", " ", "  ", "    ", "\t", "a", "b ", "é", "👍", words, "w".repeat(60),
  "**", "_", "~~", "~", "`", "``", "```", "\\```", "\\", "[", "]", "](", ")", "(", "![", "[a]", "![a]", "[a][]", "[^a]",
  "[^a]: ", "[a]: b", "[a]: https://a.b/", "<", "<a", "<!--", "</", "<?", "https://a.b/", "http://a", "&amp;", "&", "&#1;",
  "#", "# ", "=", "---", "===", "***", "|", "|a", "|-", "|-|-|", "- [ ] ", "- [x] a", "EV-412", "EV-412 ", "@sam.r ",
  "\"", "'", ":", "!", "?", ".", "\u00a0", "\u200b",
];
const ends = ["\n", "\n", "\n", "\n\n", "", "", " ", "\r", "\n\t", "\n  ", "\n    "];
// prettier-ignore
const starts = [
  "", "", "", `[a]: https://a.b/${"x".repeat(20_000)}\n\n`, "[^a]: b\n\n", "|a|b|c\n|-|-|-\n", "> ", "- ", "> - a\n",
  "- ".repeat(9), "> ".repeat(9),
];

/** The same numbers every time, so a text that fails once fails again. */
const randomFrom = (seed: number) => () => {
  seed = (seed * 1_664_525 + 1_013_904_223) % 2 ** 32;
  return seed / 2 ** 32;
};

const randomText = (random: () => number, longest: number) => {
  const pick = (list: string[]) => list[Math.floor(random() * list.length)]!;
  const some = (most: number, make: () => string) =>
    Array.from({ length: 1 + Math.floor(random() * most) }, make).join("");
  const part = () => some(3, () => some(5, () => pick(pieces)) + pick(ends));
  const [start, first, second, share] = [pick(starts), part(), random() < 0.4 ? part() : "", random()];
  return asMuchAsAllowed(
    (times) => start + first.repeat(Math.ceil(times * share)) + second.repeat(Math.floor(times * (1 - share))),
    Math.max(longest, start.length + 1_000),
  );
};

// Counting makes it slower, and the tests share a busy machine.
describe("what drawing a text costs", { timeout: 120_000 }, () => {
  it.each(hostile)("stays small for %s", (_, text) => expectCheap(text));

  it.each(worst)("stays small for %s", (_, make) => expectCheap(asMuchAsAllowed(make)));

  it("stays small for texts made at random from every kind of mark", () => {
    const random = randomFrom(7);
    for (let count = 0; count < 60; count++) expectCheap(randomText(random, LONGEST.description));
  });

  it("stays small for a whole page of comments", () => {
    const random = randomFrom(3);
    const pages = [
      ...worst.map(([, make]) => {
        const text = asMuchAsAllowed(make, LONGEST.comment);
        return Array.from({ length: 20 }, () => text);
      }),
      ...Array.from({ length: 5 }, () => Array.from({ length: 20 }, () => randomText(random, LONGEST.comment))),
    ];
    for (const texts of pages) {
      const { steps, html } = costOf(texts, 2);
      expect(steps, texts[0]!.slice(0, 200)).toBeLessThan(3 * MOST_STEPS);
      // What was typed is on the page in any case.
      expect(html - texts.join("").length, texts[0]!.slice(0, 200)).toBeLessThan(3 * MOST_HTML);
    }
  });
});
