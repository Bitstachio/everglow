import en from "./messages";

/** Words every screen uses the same way. They live in `common` so a change lands in one place. */
const SHARED = [
  "Cancel",
  "Close",
  "Save",
  "Try again",
  "Try again.",
  "Something went wrong. Try again.",
  "Not now",
  "Open Settings",
  "Organizer",
  "Participant",
  "Viewer",
  "Take a photo",
  "Choose from Photos",
  "Move and scale",
];

const keysWithValue = (node: unknown, value: string, path: string): string[] => {
  if (typeof node === "string") return node === value ? [path] : [];
  if (node && typeof node === "object") {
    return Object.entries(node).flatMap(([key, child]) => keysWithValue(child, value, `${path}.${key}`));
  }
  return [];
};

test.each(SHARED)("%s is defined once, in common", (value) => {
  const { common, ...features } = en;

  expect(keysWithValue(common, value, "common")).toHaveLength(1);
  expect(keysWithValue(features, value, "en")).toEqual([]);
});
