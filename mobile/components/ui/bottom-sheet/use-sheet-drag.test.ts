import { shouldDismissDrag } from "./use-sheet-drag";

test("keeps a short drag", () => {
  expect(shouldDismissDrag(40, 0)).toBe(false);
});

test("dismisses a long drag", () => {
  expect(shouldDismissDrag(80, 0)).toBe(true);
});

test("dismisses a flick", () => {
  expect(shouldDismissDrag(20, 1)).toBe(true);
});
