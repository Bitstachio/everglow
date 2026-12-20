/**
 * The height at which a list of `height` or less ends in the middle of a row,
 * so that it doesn't look finished. `row` is the first of the equal rows: its
 * top and its height. Too short for half a row, the list keeps its height.
 */
export const endMidRow = (height: number, row: { y: number; height: number }): number => {
  // The hundredth absorbs rounding: a height that already ends mid-row stays as it is.
  const whole = Math.floor((height - row.y) / row.height - 0.5 + 0.01);
  return row.height > 0 && whole >= 0 ? row.y + (whole + 0.5) * row.height : height;
};
