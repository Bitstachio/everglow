import { OPTIONS_GAP, placePreview } from "./hold-preview";

const phone = { screen: { width: 390, height: 844 }, insets: { top: 47, bottom: 34 }, textScale: 1 };
const middle = { x: 130, y: 380, size: 125 };
const bottomOf = (place: ReturnType<typeof placePreview>) => place.y + place.height + OPTIONS_GAP + place.optionsHeight;

test("a photo opens where it was, centered on its place", () => {
  const place = placePreview({ ...phone, tile: middle, aspect: 1.5, optionsHeight: 172 });
  expect(place.width).toBe(355);
  expect(place.y + place.height / 2).toBeCloseTo(middle.y + middle.size / 2);
});

test("a very tall photo stops at half the screen, over options wider than it", () => {
  const place = placePreview({ ...phone, tile: middle, aspect: 0.45, optionsHeight: 172 });
  expect(place.height).toBeCloseTo(422);
  expect(place.optionsWidth).toBe(280);
});

test("in the last row it moves up only as far as its options need", () => {
  const place = placePreview({ ...phone, tile: { ...middle, y: 700 }, aspect: 1.5, optionsHeight: 256 });
  expect(bottomOf(place)).toBeCloseTo(844 - 34 - 7);
});

test("in the first row it stays clear of the clock", () => {
  expect(placePreview({ ...phone, tile: { ...middle, y: 0 }, aspect: 0.75, optionsHeight: 172 }).y).toBe(54);
});

test("large text takes room from the photo, not from the options", () => {
  const place = placePreview({ ...phone, tile: middle, aspect: 0.75, optionsHeight: 480, textScale: 2 });
  expect(place.optionsHeight).toBe(480);
  expect(place.height).toBeLessThan(270);
  expect(bottomOf(place)).toBeLessThanOrEqual(844 - 34 - 7);
});

test("options too tall for the screen scroll, and the photo still shows", () => {
  const place = placePreview({
    screen: { width: 360, height: 640 },
    insets: { top: 24, bottom: 0 },
    tile: middle,
    aspect: 0.75,
    optionsHeight: 620,
    textScale: 2,
  });
  expect(place.height).toBeCloseTo(96);
  expect(bottomOf(place)).toBeCloseTo(633);
});
