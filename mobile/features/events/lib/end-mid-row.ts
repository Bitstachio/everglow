/** How much of the last row shows: past the middle of its text, and clearly not all of it. */
const SHOWN = 0.6;

/**
 * The height at which a list of `height` or less ends inside a row, so that it
 * doesn't look finished. `row` is the top and the height of one of the equal
 * rows. Too short for that much of it, the list keeps its height.
 */
export const endMidRow = (height: number, row: { y: number; height: number }): number => {
  // The hundredth absorbs rounding: a height that already ends inside a row stays as it is.
  const whole = Math.floor((height - row.y) / row.height - SHOWN + 0.01);
  return row.height > 0 && whole >= 0 ? row.y + (whole + SHOWN) * row.height : height;
};
