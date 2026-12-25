import { expect, it } from "vitest";
import { formatStorage } from "@/lib/storage";

const FREE = "3221225472";

it.each([
  ["0", FREE, "0 of 3 GB"],
  ["52428800", FREE, "Under 0.1 of 3 GB"],
  ["2576980378", FREE, "2.4 of 3 GB"],
  ["3221225471", FREE, "2.9 of 3 GB"],
  [FREE, FREE, "3 of 3 GB"],
  ["1610612736000", null, "1,500 GB"],
])("%s bytes of %s is %s", (used, limit, text) => {
  expect(formatStorage(used, limit)).toBe(text);
});
