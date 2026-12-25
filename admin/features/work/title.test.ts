import { describe, expect, it } from "vitest";
import { titleSchema } from "@/features/work/input";

describe("a title", () => {
  it("is one line without spare spaces", () => {
    expect(titleSchema.parse("  Two  spaces\n and\ta\u00A0line ")).toBe("Two spaces and a line");
    expect(titleSchema.parse(` ${"a".repeat(200)} `)).toHaveLength(200);
    expect(titleSchema.safeParse("a".repeat(201)).success).toBe(false);
  });

  it.each(["Fix", "修復", "🙂", "?", "é", "👩‍👩‍👧", "\u200Bx"])("shows something: %j", (title) => {
    expect(titleSchema.safeParse(title).success).toBe(true);
  });

  it.each(["", " \n ", "\u200B\u2060", "\u00AD", "\u3164", "\u2800", "\uFEFF", "\u0301", "\u202E"])(
    "is refused when it shows nothing: %j",
    (title) => {
      expect(titleSchema.safeParse(title).success).toBe(false);
    },
  );
});
