import { endMidRow } from "./end-mid-row";

// Two rows and a heading above, as in the time zone list.
const row = { y: 176, height: 46.5 };

test.each([
  ["at a row's end", 176 + 46.5 * 4],
  ["just into a row", 176 + 46.5 * 4 + 3],
  ["near a row's end", 176 + 46.5 * 5 - 1],
])("a list cut %s ends inside one instead, and is never taller", (_, height) => {
  const result = endMidRow(height, row);

  expect(((result - row.y) / row.height) % 1).toBeCloseTo(0.6);
  expect(result).toBeLessThanOrEqual(height);
  expect(height - result).toBeLessThan(row.height);
});

test("a list that already ends inside a row stays as it is, also after rounding", () => {
  const height = endMidRow(420, row);

  expect(endMidRow(height, row)).toBe(height);
  expect(endMidRow(height - 0.2, row)).toBe(height);
});

test("keeps the height when there is no room for part of a row", () => {
  expect(endMidRow(150, row)).toBe(150);
});
