import { describe, expect, it } from "vitest";
import { canMatch, readSearch } from "@/lib/search-text";

describe("readSearch", () => {
  it.each([
    [" @petra ", "@petra"],
    ["  ", null],
    ["", null],
    [undefined, null],
    [["a", "b"], null],
  ])("reads %j as %j", (value, search) => {
    expect(readSearch(value)).toBe(search);
  });
});

describe("canMatch", () => {
  it.each(["petra.lund", "Fête 🎉", "e0000000-0000-4000-8000-000000000001", "जन्मदिन", "شهرزاد"])(
    "lets %j through",
    (search) => {
      expect(canMatch(search, 50)).toBe(true);
    },
  );

  it.each(["x".repeat(51), "a\u0000b", "a\u202eb", "\u200b"])("stops %j", (search) => {
    expect(canMatch(search, 50)).toBe(false);
  });
});
