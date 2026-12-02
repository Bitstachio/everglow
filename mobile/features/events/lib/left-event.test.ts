import { buildEvent } from "../testing/fixtures";
import { handOverLeftEvent, takeLeftEvent } from "./left-event";

test("Home reads the roll you left once", () => {
  const left = { event: buildEvent({ title: "Sam & Jo’s wedding" }), photos: [] };
  expect(takeLeftEvent()).toBeNull();
  handOverLeftEvent(left);
  expect(takeLeftEvent()).toBe(left);
  expect(takeLeftEvent()).toBeNull();
});
