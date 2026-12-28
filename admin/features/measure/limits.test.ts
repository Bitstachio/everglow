import { expect, it } from "vitest";
import { allRefusals } from "@/features/measure/limits";

it("adds the limits up, and doesn’t guess when one is missing", () => {
  expect(
    allRefusals({
      activeEvents: { value: 67, previous: 52 },
      eventMembers: { value: 23, previous: null },
      eventStorage: { value: 41, previous: 33 },
    }),
  ).toEqual({ value: 131, previous: null });
});
