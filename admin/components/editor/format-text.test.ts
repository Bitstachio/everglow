import { describe, expect, it } from "vitest";
import { type Format, formatText } from "@/components/editor/format-text";

/** Square brackets with bars mark what is selected: "a [|b|] c". */
const read = (marked: string) => {
  const start = marked.indexOf("[|");
  const end = marked.indexOf("|]") - 2;
  return { text: marked.replace("[|", "").replace("|]", ""), start, end };
};

const press = (format: Format, marked: string) => {
  const selection = read(marked);
  const { from, to, insert, start, end } = formatText(format, selection);
  const text = selection.text.slice(0, from) + insert + selection.text.slice(to);
  return `${text.slice(0, start)}[|${text.slice(start, end)}|]${text.slice(end)}`;
};

describe("formatText", () => {
  it.each<[Format, string, string]>([
    ["bold", "save [|100|] photos", "save **[|100|]** photos"],
    ["bold", "save **[|100|]** photos", "save [|100|] photos"],
    ["italic", "[||]", "_[||]_"],
    ["code", "uses [|GET /photos|].", "uses `[|GET /photos|]`."],
    ["heading", "one\nGo[||]al\nthree", "one\n## Goal[||]\nthree"],
    ["heading", "## Go[||]al", "Goal[||]"],
    ["list", "one\nt[|wo\nth|]ree\nfour", "one\n[|- two\n- three|]\nfour"],
    ["checklist", "[||]", "- [ ] [||]"],
    ["quote", "[|a\nb|]", "[|> a\n> b|]"],
    ["link", "see [|the docs|]", "see [the docs]([|https://|])"],
    ["link", "[||]", "[text]([|https://|])"],
  ])("%s on %j", (format, before, after) => {
    expect(press(format, before)).toBe(after);
  });
});
