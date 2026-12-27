import { PixelRatio, Platform, type TextStyle } from "react-native";

/** Enough for the largest title at the largest text it follows, in points. */
const ROOM = 6;

/**
 * Room for the tails and accents of a large title. Its lines are lower than its
 * letters, and Android cuts what is outside the text's own box: the "g" of
 * "message", the ring of "Åsa". The margins take the room back, so nothing on
 * the page moves, and a title's own margins go on a view around it.
 *
 * In whole pixels: Android draws in the padding under a text only when the text
 * and its padding fill the box exactly. The tiny extra keeps a rounding error
 * from losing one.
 */
export const titleRoom = (): TextStyle | undefined => {
  if (Platform.OS !== "android") return undefined;
  const density = PixelRatio.get();
  const room = (Math.ceil(ROOM * density) + 0.00001) / density;
  return { paddingVertical: room, marginVertical: -room };
};
