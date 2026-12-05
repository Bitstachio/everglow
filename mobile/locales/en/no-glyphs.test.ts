import en from "./messages";

// Buttons draw their own forward mark; a glyph baked into a string has to be
// kept by every translator and read out by screen readers.
const BUTTON_GLYPHS = /[▸‹✓✕⇥↻↗⦸✂↓]/;

const strings = (node: unknown, path: string): [string, string][] => {
  if (typeof node === "string") return [[path, node]];
  if (node && typeof node === "object") {
    return Object.entries(node).flatMap(([key, child]) => strings(child, `${path}.${key}`));
  }
  return [];
};

test("no button label carries a glyph", () => {
  const withGlyphs = strings(en, "en").filter(([, value]) => BUTTON_GLYPHS.test(value));
  // Not buttons: the pencil note pointing at the shutter, and the frame number printed on onboarding's sample photo.
  expect(withGlyphs).toEqual([
    ["en.event.footer.firstShot", "first shot’s yours ↓"],
    ["en.onboarding.name.photoNumber", "▸ 142"],
  ]);
});
