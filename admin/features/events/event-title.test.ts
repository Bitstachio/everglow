import { describe, expect, it } from "vitest";
import { titleProblem } from "@/features/events/event-title";

describe("titleProblem", () => {
  it.each(["Lake", "Été à la plage 🎉", "結婚式", "x".repeat(100)])("takes %s", (title) => {
    expect(titleProblem(title, "Lake weekend")).toBeNull();
  });

  it.each([
    ["", /Type a new title/],
    ["\u200b \u2800", /Type a new title/],
    ["x".repeat(101), /up to 100/],
    ["Lake\nweekend", /nobody can see/],
    ["Lake \u202eweekend", /nobody can see/],
    ["Lake weekend", /has now/],
  ])("says what is wrong with %j", (title, problem) => {
    expect(titleProblem(title, "Lake weekend")).toMatch(problem);
  });
});
