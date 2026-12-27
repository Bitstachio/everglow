import { describe, expect, it } from "vitest";
import { aboutCallerWords, reasonName } from "@/features/measure/reasons";

describe("reasonName", () => {
  it("reads well for a reason that has no name here yet", () => {
    expect(reasonName("SPAM")).toBe("Spam");
    expect(reasonName("SELF_HARM")).toBe("Self harm");
  });
});

describe("aboutCallerWords", () => {
  it("says how many are left out, and nothing when none are", () => {
    expect(aboutCallerWords(0)).toBe("");
    expect(aboutCallerWords(1)).toBe("1 report about you is not included.");
    expect(aboutCallerWords(2)).toBe("2 reports about you are not included.");
  });
});
