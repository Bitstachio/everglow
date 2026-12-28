import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { drawMarkdown, Markdown } from "@/features/work/markdown";
import { allowTexts } from "@/features/work/markdown-limits";
import type { Mentions } from "@/features/work/markdown-plugins";

const SAM = "00000000-0000-4000-8000-000000000002";
const mentions: Mentions = {
  members: [{ id: SAM, kind: "PERSON", name: "Sam Reyes", handle: "sam.r" }],
  issues: [{ key: "EV-412", title: "Save several photos", status: "IN_REVIEW" }],
};

const show = (text: string, named: Partial<Mentions> = {}) =>
  render(<Markdown text={text} mentions={{ members: [], issues: [], ...named }} />).container;

const linksOf = (container: HTMLElement) =>
  [...container.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")]);

/** Everything in a page that can load something, run something or lead somewhere by itself. */
const DANGEROUS =
  "script, style, img, picture, source, video, audio, iframe, object, embed, link, meta, base, form, button, input, svg image, [src], [srcset], [style*='url']";

afterEach(cleanup);

// Long texts take their time on a busy machine. What they may cost is in markdown-cost.test.tsx.
describe("hostile text", { timeout: 60_000 }, () => {
  it.each([
    "<script>alert(1)</script>",
    "Hello <img src=x onerror=alert(1)> there",
    "<iframe src='https://example.com'></iframe>",
    "<a href='javascript:alert(1)' onclick='alert(1)'>click</a>",
    "<style>body{display:none}</style>",
    "<svg><script>alert(1)</script></svg>",
    "<form action='https://example.com'><input name=password></form>",
    "<!-- hidden from people, read by agents -->",
    "<details open ontoggle=alert(1)>x</details>",
  ])("shows HTML as the text it is: %s", (html) => {
    const container = show(html);
    expect(container.querySelector(DANGEROUS)).toBeNull();
    expect(container.querySelector("a, details")).toBeNull();
    expect(container.textContent).toContain(html.trim());
    const attributes = [...container.querySelectorAll("*")].flatMap((element) => element.getAttributeNames());
    expect(attributes.filter((name) => name.startsWith("on"))).toEqual([]);
  });

  it.each([
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x](java&#115;cript:alert(1))",
    "[x](&#x6a;avascript:alert(1))",
    "[x](<java\tscript:alert(1)>)",
    "[x](<&#1;javascript:alert(1)>)",
    "[x](vbscript:msgbox(1))",
    "[x](data:text/html;base64,PHNjcmlwdD4=)",
    "[x](blob:https://example.com/1)",
    "[x](file:///etc/passwd)",
    "[x][1]\n\n[1]: javascript:alert(1)",
    "<javascript:alert(1)>",
    // Pages of this dashboard: a link that says one thing and signs the reader out.
    "[x](/auth/logout)",
    "[x](//example.com)",
    "[x](#main)",
    "[x](?status=done)",
    "[x](https:evil)",
  ])("makes no link of %s", (text) => {
    expect(show(text).querySelector("a")).toBeNull();
  });

  it.each(["![cat](https://example.com/cat.png)", "![cat][1]\n\n[1]: https://example.com/cat.png"])(
    "loads no picture, and links to it instead: %s",
    (text) => {
      const container = show(text);
      expect(container.querySelector(DANGEROUS)).toBeNull();
      expect(linksOf(container)).toEqual([["Image: cat", "https://example.com/cat.png"]]);
    },
  );

  it("links no picture with an address that isn't safe", () => {
    const container = show("![cat](javascript:alert(1)) ![](data:image/svg+xml,x)");
    expect(container.querySelector(`a, ${DANGEROUS}`)).toBeNull();
    expect(container.textContent).toBe("Image: cat Image");
  });

  it("opens links to other sites without telling them where from", () => {
    const container = show("[docs](https://example.com) and <mailto:team@example.com> and http://example.com/a");
    expect(linksOf(container)).toEqual([
      ["docs", "https://example.com"],
      ["mailto:team@example.com", "mailto:team@example.com"],
      ["http://example.com/a", "http://example.com/a"],
    ]);
    container.querySelectorAll("a").forEach((link) => expect(link.rel).toBe("noopener noreferrer"));
  });

  it.each([
    ["See http://example.com/a.", "http://example.com/a"],
    ["(see HTTPS://example.com/a_(b)?)", "HTTPS://example.com/a_(b)"],
    ["**https://example.com/a**, and more", "https://example.com/a"],
    ["https://example.com/main/__tests__/__init__.py", "https://example.com/main/__tests__/__init__.py"],
    ["https://example.com/~sam/*a*b?x=1&y=(2)#c!", "https://example.com/~sam/*a*b?x=1&y=(2)#c"],
    ["https://example.com/`code`", "https://example.com/"],
    ["|a|b|\n|-|-|\n|https://example.com/a|b|", "https://example.com/a"],
  ])("finds the bare address in %s", (text, address) => {
    expect(linksOf(show(text))).toEqual([[address, address]]);
  });

  it.each([
    "xhttp://example.com",
    "http://",
    "http://?",
    "https:/example.com",
    "`http://example.com`",
    "me@example.com",
  ])("finds no address in %s", (text) => expect(show(text).querySelector("a")).toBeNull());

  it("keeps brackets that belong to an address", () => {
    expect(linksOf(show("[https://example.com/?a[]=1]"))).toEqual([
      ["https://example.com/?a[]=1", "https://example.com/?a%5B%5D=1"],
    ]);
  });

  it("never puts a link inside a link", () => {
    expect(linksOf(show("[https://example.com/a](https://example.com/b)"))).toEqual([
      ["https://example.com/a", "https://example.com/b"],
    ]);
    expect(linksOf(show("![https://example.com/a](https://example.com/b)"))).toEqual([
      ["Image: https://example.com/a", "https://example.com/b"],
    ]);
    expect(linksOf(show("[see https://example.com/a]"))).toEqual([["https://example.com/a", "https://example.com/a"]]);
  });

  it("repeats no id, whatever a text has in it", () => {
    const text = "A note[^1].\n\n[^1]: The note.\n\n# Heading";
    const container = show(text);
    expect(container.querySelector("[id]")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
  });

  it("still draws a long text that someone could have written", () => {
    const text = "## Step\n\nSee `code` and **bold** in [the docs](https://example.com).\n\n- [x] one\n- [ ] two\n\n";
    const container = show(text.repeat(120));
    expect(container.querySelectorAll("h3")).toHaveLength(120);
    expect(container.querySelectorAll("a")).toHaveLength(120);
  });

  it.each([
    ["a pasted log", `\`\`\`\n${"2026-01-01 12:00:00 [info] <request> * done\n".repeat(550)}\`\`\``, "pre", 1],
    ["a list of two thousand items", "- One more thing to check\n".repeat(2_000), "li", 2_000],
    ["steps with details", "1. Open the page\n   - It loads\n   - It is fast\n\n".repeat(200), "ol li", 600],
    ["a checklist", "- [ ] Look at one more screen\n".repeat(500), "li", 500],
    ["a table", `|Name|Size|\n|-|-|\n${"|photo|large|\n".repeat(1_400)}`, "tr", 1_401],
    ["hundreds of issues", "- EV-412 waits for @sam.r\n".repeat(700), "a", 1_400],
    ["quoted mail", `${"> One more line of it\n".repeat(1_500)}\nThanks`, "blockquote", 1],
  ])("still draws %s", (_, text, selector, count) => {
    expect(show(text, mentions).querySelectorAll(selector)).toHaveLength(count);
  });

  const manyLists = `${"- ".repeat(2_900)}a${"\n".repeat(2_900)}b`;
  it.each([
    ["behind a byte order mark", `\uFEFF${manyLists}`],
    ["in a footnote", `[^a]: ${manyLists}`],
    ["in a footnote with a bracket in its name", `[^\\]]: ${manyLists}`],
    ["behind spaces that aren't spaces", `\u00a0\n\u2028\n${manyLists}`],
    ["with old line ends", manyLists.replaceAll("\n", "\r")],
    [
      "line by line, each five tabs deeper",
      Array.from({ length: 99 }, (_, line) => `${"\t".repeat(5 * line)}${"- ".repeat(10)}a`).join("\n"),
    ],
  ])("shows thousands of lists in each other as they were typed, %s", (_, text) => {
    expect(show(text).textContent).toBe(text);
  });

  it("counts only the lists and quotes that are open", () => {
    const container = show("- a\n  - b\n\n> c\n\ntext\n\n".repeat(200));
    expect(container.querySelectorAll("blockquote")).toHaveLength(200);
    expect(container.querySelectorAll("ul ul")).toHaveLength(200);
    expect(show(`${"> ".repeat(20)}a`).querySelectorAll("blockquote")).toHaveLength(20);
    expect(show(`${"> ".repeat(21)}a`).querySelector("blockquote")).toBeNull();
  });

  it("shows a text it won't draw as it was typed", () => {
    const steps = Array.from({ length: 100 }, (_, step) => `${"  ".repeat(step)}- a`).join("\n");
    for (const text of [steps, `${">".repeat(5_000)} hello`]) expect(show(text).textContent).toBe(text);
  });
});

describe("a page of texts", { timeout: 60_000 }, () => {
  const table = `|a|b|c|d|e|f\n|-|-|-|-|-|-\n${"|a|b|c|d|e|f\n".repeat(1_400)}`;

  /** Which of the texts on one page are drawn and not shown as they were typed. */
  const drawnOf = (texts: string[]) => {
    const allow = allowTexts(2);
    return texts.map((text) => {
      const { container } = render(drawMarkdown({ text, mentions }, allow()));
      const isDrawn = container.querySelector("p.whitespace-pre-wrap") === null;
      if (!isDrawn) expect(container.textContent).toBe(text);
      cleanup();
      return isDrawn;
    });
  };

  it("draws the first ones, and shows the rest as they were typed when it gets too much", () => {
    const drawn = drawnOf([...Array.from({ length: 8 }, () => table), "**Short**"]);
    expect(drawn).toEqual([true, true, true, true, false, false, false, false, true]);
  });

  it("draws every one of twenty long comments someone could have written", () => {
    const text = "## Step\n\nSee `code` and **bold** in [the docs](https://example.com).\n\n- [x] one\n- [ ] two\n\n";
    expect(drawnOf(Array.from({ length: 20 }, () => text.repeat(20)))).not.toContain(false);
    const addresses = "See https://example.com/a_b and EV-412\n".repeat(50);
    expect(drawnOf(Array.from({ length: 20 }, () => addresses))).not.toContain(false);
  });
});

describe("mentions", () => {
  it("become links where the tracker says who and what they are", () => {
    const container = show("Ask @sam.r, or @SAM.R. See EV-412.", mentions);
    expect(linksOf(container)).toEqual([
      ["@sam.r", `/issues?assignee=${SAM}`],
      ["@SAM.R", `/issues?assignee=${SAM}`],
      ["EV-412", "/issues/EV-412"],
    ]);
    expect(container.textContent).toBe("Ask @sam.r, or @SAM.R. See EV-412.");
    expect(screen.getByRole("link", { name: "EV-412" }).title).toBe("Save several photos (In Review)");
  });

  it("stay plain text when the tracker doesn't name them", () => {
    expect(show("Ask @sam.r about EV-412 and EV-999").querySelector("a")).toBeNull();
    expect(linksOf(show("@dana EV-999 @constructor EV-412", mentions))).toEqual([["EV-412", "/issues/EV-412"]]);
  });

  it("stay as they are in code, in links and in longer words", () => {
    const text = "`@sam.r EV-412` me@sam.r EV-412-save [EV-412](https://example.com)\n\n```\nEV-412\n```";
    expect(linksOf(show(text, mentions)).filter(([, href]) => href?.startsWith("/"))).toEqual([]);
  });

  it("work inside bold text, lists and headings", () => {
    expect(linksOf(show("# EV-412\n\n- **@sam.r**", mentions))).toHaveLength(2);
  });
});

describe("what people write", () => {
  it("keeps the line breaks of a comment", () => {
    expect(show("one\ntwo").querySelectorAll("br")).toHaveLength(1);
    expect(show("one  \ntwo").querySelectorAll("br")).toHaveLength(1);
  });

  it("says which boxes of a checklist are ticked, and offers none to tick", () => {
    show("- [x] Written\n- [ ] Tested");
    expect(screen.getByRole("img", { name: "Done:" })).toBeDefined();
    expect(screen.getByRole("img", { name: "To do:" })).toBeDefined();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("puts every heading under the title of its card", () => {
    show("# One\n\n###### Six");
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(2);
  });
});
