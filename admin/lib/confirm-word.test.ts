import { describe, expect, it } from "vitest";
import { confirmWord, isSameWord } from "@/lib/confirm-word";

describe("confirmWord", () => {
  it.each(["petra.lund", "Petra’s 30th 🎉", "Bachelor party, Montréal", "2026"])("asks for the name: %s", (name) => {
    expect(confirmWord(name, "Remove Photo")).toBe(name);
  });

  it.each([null, undefined, "", "🎉🎉", "夏の旅行", "A very long title that nobody would want to type out in full"])(
    "asks for the action when the name is no use: %s",
    (name) => {
      expect(confirmWord(name, "Remove Photo")).toBe("Remove Photo");
    },
  );
});

describe("isSameWord", () => {
  it.each([
    ["petra.lund", "petra.lund"],
    ["  Petra.Lund ", "petra.lund"],
    ["@petra.lund", "petra.lund"],
    ["petra's 30TH", "Petra’s 30th 🎉"],
    ["bachelor party  montreal", "Bachelor party, Montréal"],
  ])("takes %j for %j", (typed, word) => {
    expect(isSameWord(typed, word)).toBe(true);
  });

  it.each(["", "petra", "petra.lunde"])("doesn't take %j", (typed) => {
    expect(isSameWord(typed, "petra.lund")).toBe(false);
  });
});
