import { validateSync } from "class-validator";
import { hasControlCharacters, IsReadableLine, IsReadableText } from "./is-readable-text.decorator";

class Line {
  @IsReadableLine()
  value: unknown;
}

class Text {
  @IsReadableText()
  value: unknown;
}

const accepts = (type: typeof Line | typeof Text, value: unknown): boolean =>
  validateSync(Object.assign(new type(), { value })).length === 0;

describe("IsReadableLine", () => {
  it.each([
    "Zoë & João's 30th 🎉",
    "👩‍👩‍👧",
    "می‌خواهم",
    "שלום \u200fעולם",
    "e\u0301cole",
    "日本の結婚式",
    "Line’s – “party”",
    "a\tb",
    "7",
  ])("accepts %j", (value) => {
    expect(accepts(Line, value)).toBe(true);
  });

  it.each([
    ["NUL", "a\u0000b"],
    ["another control character", "a\u0001b"],
    ["delete", "a\u007fb"],
    ["a C1 control character", "a\u0085b"],
    ["a line break", "a\nb"],
    ["a direction override", "Sam \u202egro"],
    ["only spaces", "   "],
    ["only a zero-width space", "\u200b"],
    ["only joiners", "\u200d\u200d"],
    ["only a blank letter", "\u3164"],
    ["nothing", ""],
    ["a number", 7],
    ["an object", {}],
  ])("refuses %s", (_label, value) => {
    expect(accepts(Line, value)).toBe(false);
  });
});

describe("IsReadableText", () => {
  it("accepts line breaks, tabs and an empty text", () => {
    expect(accepts(Text, "One\nTwo\r\n\tThree")).toBe(true);
    expect(accepts(Text, "")).toBe(true);
  });

  it.each(["a\u0000b", "a\u0001b", "a\u007fb", 7, null])("refuses %j", (value) => {
    expect(accepts(Text, value)).toBe(false);
  });
});

describe("hasControlCharacters", () => {
  it("finds one anywhere in the text", () => {
    expect(hasControlCharacters("invite-token")).toBe(false);
    expect(hasControlCharacters("invite\u0000token")).toBe(true);
  });
});
