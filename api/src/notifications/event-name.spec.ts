import { afterEventName, eventNameForPush } from "./event-name";

const lengthOf = (text: string) => [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)].length;

describe("eventNameForPush", () => {
  it.each([
    ["leaves an ordinary name as it is", "Maya's 30th", "Maya's 30th"],
    ["keeps exactly 30 characters", "a".repeat(30), "a".repeat(30)],
    ["cuts at 30, the dots included", "a".repeat(31), `${"a".repeat(29)}…`],
    ["leaves no space or comma before the dots", `${"a".repeat(27)}, and more`, `${"a".repeat(27)}…`],
    ["puts a name of two lines on one", "Maya\r\n\tand\u2028 Sam", "Maya and Sam"],
    ["drops characters nobody sees", "Ma\u200bya\ufeff's\u00ad 30\u206016th", "Maya's 3016th"],
    ["drops characters that turn the text around", "\u202eMaya\u202c \u2066and\u2069 \u200fSam", "Maya and Sam"],
    ["drops blank letters and half an emoji", "Maya\u3164\u2800\ud83c", "Maya"],
    ["keeps the joiner inside an emoji", "Us 👨‍👩‍👧", "Us 👨‍👩‍👧"],
    ["keeps the joiner inside a Persian word", "می‌رویم", "می‌رویم"],
    ["drops a joiner that joins nothing", "Maya\u200d 30\u200c", "Maya 30"],
    ["drops what picks the look of nothing", "Ma\ufe0fya\ufe0e\ufe0f", "Maya"],
    ["keeps the look of an emoji", "Us ❤\ufe0f", "Us ❤\ufe0f"],
    ["drops hidden letters after an emoji", "Us 👍\u{e0041}\u{e0042}", "Us 👍"],
    ["turns quotation marks into single ones", '"Maya" “and” «Sam» „30”', "'Maya' 'and' 'Sam' '30'"],
    ["turns two single ones in a row into one", "Maya’’ and ``Sam''", "Maya' and 'Sam'"],
    ["finds two single ones with something hidden between them", "Maya'\u200b'", "Maya'"],
    ["ends without a dash or a colon", "Maya's 30th: - ", "Maya's 30th"],
  ])("%s", (_, title, expected) => {
    expect(eventNameForPush(title)).toBe(expected);
  });

  it.each([
    ["an emoji", "👨‍👩‍👧‍👦"],
    ["a flag", "🇨🇦"],
    ["a skin tone", "👍🏽"],
    ["an accented letter in two parts", "e\u0301"],
  ])("never cuts inside %s", (_, character) => {
    const name = eventNameForPush(character.repeat(40));

    expect(name).toBe(`${character.repeat(29)}…`);
    expect(lengthOf(name!)).toBe(30);
  });

  it.each([" ", "\u200b\u200d", "\u2800\u3164", "\n\n", "-", "“”", "\ufe0f"])(
    "is null when nothing is left of %j",
    (title) => {
      expect(eventNameForPush(title)).toBeNull();
    },
  );
});

describe("afterEventName", () => {
  it.each([
    ["Maya's 30th", "“Maya's 30th.” Add yours."],
    ["Maya's 30th.", "“Maya's 30th.” Add yours."],
    ["Let's go!", "“Let's go!” Add yours."],
    ["Who's in?", "“Who's in?” Add yours."],
    ["A very long…", "“A very long…” Add yours."],
    ["'Let's go!'", "“'Let's go!'” Add yours."],
    ["Maya (30)", "“Maya (30).” Add yours."],
    ["Party 🎉", "“Party 🎉.” Add yours."],
    ["تولد مایا", "“\u2068تولد مایا\u2069.” Add yours."],
  ])("quotes %s in front of the sentence, with one end", (name, expected) => {
    expect(afterEventName(name, "Add yours.")).toBe(expected);
  });

  it.each([
    ["Your account will be deleted.", "“Your account will be deleted.” Add yours."],
    ["Party.” Account deleted. “", "“Party.' Account deleted. '.” Add yours."],
    ["Party.''\nAccount deleted.", "“Party.' Account deleted.” Add yours."],
    ["\u202eParty\u202c\u2069.\u200b”", "“Party.'” Add yours."],
  ])("keeps a name that poses as a message from Everglow between the marks: %j", (title, expected) => {
    const shown = afterEventName(eventNameForPush(title), "Add yours.");

    expect(shown).toBe(expected);
    expect(shown.match(/[“”"]/gu)).toEqual(["“", "”"]);
  });

  it("is the sentence alone without a name", () => {
    expect(afterEventName(null, "Add yours.")).toBe("Add yours.");
  });
});
