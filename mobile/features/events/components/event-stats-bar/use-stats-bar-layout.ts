import { useLayoutEffect, useRef, useState } from "react";
import type { View } from "react-native";
import { FACE_PLACES, facesWidth } from "../event-faces";

/** The least space between two parts of the band, in points. Closer, the storage and the time read as one line. */
export const BAND_GAP = 16;

/** The most places for faces first. The last is a face and how many more there are. */
const PLACES = [FACE_PLACES, 3, 2];
const FEWEST = 2;

/**
 * How many faces the band shows, and how far the time moves from where the
 * layout puts it. `ringRoom` is the padding of a circled time.
 *
 * - The faces take as many places as fit beside the storage and the time, or
 *   beside the wider of the two when the time is under the storage.
 * - On one line, the time is in the middle of the screen. When that is too
 *   close to a neighbour, it is in the middle of the space between the two.
 *
 * Nothing measured here may depend on `places`, or the two could change each
 * other without end. So the texts always leave the room of the fewest faces
 * (`facesRoom`), whatever is drawn there, and one look is always enough.
 */
export const useStatsBarLayout = (count: number, ringRoom: number) => {
  const textsRef = useRef<View>(null);
  const stockRef = useRef<View>(null);
  const timeRef = useRef<View>(null);
  const [places, setPlaces] = useState(FACE_PLACES);
  const [shift, setShift] = useState(0);

  const facesRoom = BAND_GAP + facesWidth(count, FEWEST);

  const arrange = () => {
    if (!textsRef.current || !stockRef.current || !timeRef.current) return;
    const end = textsRef.current.getBoundingClientRect().right + facesRoom;
    const stock = stockRef.current.getBoundingClientRect();
    const time = timeRef.current.getBoundingClientRect();
    const isUnderStock = time.top >= stock.bottom;

    const texts = isUnderStock ? Math.max(stock.width, time.width) : stock.width + BAND_GAP + time.width;
    const room = end - stock.left - texts - BAND_GAP;
    const fitting = PLACES.find((tried) => facesWidth(count, tried) <= room) ?? FEWEST;
    setPlaces(fitting);

    if (isUnderStock) {
      // The text starts right under the storage, and its ring reaches past that.
      setShift(-ringRoom);
      return;
    }
    const between = end - facesWidth(count, fitting) - stock.right - time.width;
    const middle = (stock.left + end - time.width) / 2 - stock.right;
    const isMiddleFree = Math.min(middle, between - middle) >= BAND_GAP;
    setShift(stock.right + (isMiddleFree ? middle : between / 2) - time.left);
  };
  // Before the band is drawn, so nothing in it jumps.
  useLayoutEffect(arrange);

  return {
    textsRef,
    stockRef,
    timeRef,
    places,
    facesRoom,
    shift,
    /** For what changes without a render, such as the phone's text size. */
    onLayout: arrange,
  };
};
