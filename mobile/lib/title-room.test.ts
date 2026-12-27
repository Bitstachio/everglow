import { PixelRatio, Platform } from "react-native";
import { titleRoom } from "./title-room";

afterEach(() => jest.restoreAllMocks());

test.each([1.5, 2, 2.625, 2.75, 3, 3.5])("Android, %s pixels to a point: whole pixels, taken back", (density) => {
  jest.replaceProperty(Platform, "OS", "android");
  jest.spyOn(PixelRatio, "get").mockReturnValue(density);
  const room = Number(titleRoom()?.paddingVertical);
  // The largest title loses 4.6 points of its "g" at the largest text it follows.
  expect(room).toBeGreaterThan(5);
  expect(titleRoom()?.marginVertical).toBe(-room);
  // The phone counts in 32 bits and rounds the padding down: it must not lose a pixel, nor look like part of one more.
  const pixels = Math.fround(Math.fround(room) * Math.fround(density));
  expect(pixels - Math.floor(pixels)).toBeLessThan(0.0001);
});

test("an iPhone doesn't cut tails, so nothing is added", () => {
  jest.replaceProperty(Platform, "OS", "ios");
  expect(titleRoom()).toBeUndefined();
});
