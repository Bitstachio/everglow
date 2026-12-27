import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (pattern: string) => globSync(pattern).map((file) => ({ file, text: readFileSync(file, "utf8") }));

/** Without comments, so that they can say anything. */
const css = read("{app,components,features}/**/*.css").map(({ text }) => text.replace(/\/\*[\s\S]*?\*\//g, ""));
const colors = css.flatMap((text) =>
  [...text.matchAll(/--color-([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => ({ name: name!, value: value! })),
);
const names = new Set(colors.map(({ name }) => name));

const HEX = "#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})";

const code = read("{app,components,features}/**/*.{ts,tsx}").filter(({ file }) => !/\/generated\/|\.test\./.test(file));

/** Every match, with the file it is in. */
const find = (pattern: RegExp) =>
  code.flatMap(({ file, text }) => [...text.matchAll(pattern)].map((match) => ({ file, found: match[1] ?? match[0] })));

describe("the two themes", () => {
  it("both have a value for every color", () => {
    const both = new RegExp(`^light-dark\\(${HEX}, ${HEX}\\)$`, "i");
    expect(names.size).toBeGreaterThan(20);
    expect(colors.filter(({ value }) => value !== "initial" && !both.test(value))).toEqual([]);

    // Whatever the name: shadows and charts have colors too.
    const pairs = new RegExp(`light-dark\\(${HEX}, ${HEX}\\)`, "gi");
    const single = new RegExp(`${HEX}\\b|\\b(?:rgba?|hsla?|oklch|oklab)\\(`, "gi");
    expect(css.flatMap((text) => text.replace(pairs, "").match(single) ?? [])).toEqual([]);
  });

  it("are the only place with colors: a raw one would stay the same in the dark", () => {
    const raw = new RegExp(
      `["'\`\\s[(:](${HEX})(?=["'\`\\s\\]),;])|\\b(?:rgba?|hsla?|oklch|oklab)\\(|\\bdark:[a-z[]`,
      "gi",
    );
    expect(find(raw)).toEqual([]);
  });

  it("know every color a component names", () => {
    const used = find(
      /(?<![\w-])(?:bg|text|border|ring|outline|accent|fill|stroke)-((?:background|overlay|white|black|focus|error|on|gray|red|amber|green|blue|purple)(?:-[a-z\d]+)*)(?![\w-])/g,
    );
    expect(used.length).toBeGreaterThan(50);
    expect(used.filter(({ found }) => !names.has(found))).toEqual([]);
  });
});
