import { describe, expect, it, vi } from "vitest";
import { similarityOf, wordsOf } from "@/features/work/similar-issues";

vi.mock("server-only", () => ({}));

const similarity = (a: string, b: string) => similarityOf(wordsOf(a), wordsOf(b));

describe("similar titles", () => {
  it.each([
    ["Save several photos at once", "Save several photos"],
    ["Photo upload fails offline", "Upload of photos fails when offline"],
    ["Rotate the backup keys", "ROTATE backup key"],
  ])("%j sounds like %j", (a, b) => expect(similarity(a, b)).toBeGreaterThanOrEqual(0.6));

  it.each([
    ["Save several photos", "Delete several events"],
    ["Fix the event page", "Fix the even spacing"],
    ["Add a map", "Add a tab"],
    ["", "Save photos"],
  ])("%j doesn't sound like %j", (a, b) => expect(similarity(a, b)).toBeLessThan(0.6));

  it("reads titles in any language, and only so many words", () => {
    expect(wordsOf("Übersetzung für die Küche")).toEqual(["übersetzung", "für", "die", "küche"]);
    expect(wordsOf(Array.from({ length: 50 }, (_, n) => `word${n}`).join(" "))).toHaveLength(12);
  });
});
