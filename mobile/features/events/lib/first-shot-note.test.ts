import { pickFirstShotNote } from "./first-shot-note";

const NOTES = [
  "first shot’s yours",
  "someone gotta start",
  "first photo’s waiting",
  "yours to start",
  "let’s kick it off",
  "let’s break the ice",
] as const;

test("returns undefined when there are no notes", () => {
  expect(pickFirstShotNote([], "event-1")).toBeUndefined();
});

test("picks a note from the list", () => {
  expect(NOTES).toContain(pickFirstShotNote(NOTES, "event-1"));
});

test("keeps the same note for the same event id", () => {
  expect(pickFirstShotNote(NOTES, "event-1")).toBe(pickFirstShotNote(NOTES, "event-1"));
});

test("can pick different notes for different events", () => {
  const seen = new Set(Array.from({ length: 40 }, (_, i) => pickFirstShotNote(NOTES, `event-${i}`)));
  expect(seen.size).toBeGreaterThan(1);
});
