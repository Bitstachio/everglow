const BOX = /\[[ \t\r\nxX]\]/g;

/**
 * Where the "[" of a list item's box stands, or null. The item starts at `from` and its text at `to`, by the parser's
 * own count: that includes the box when bold text or a link comes right after it.
 */
export const findBox = (text: string, from: number, to: number): number | null => {
  const last = [...text.slice(from, to).matchAll(BOX)].at(-1);
  if (last) return from + last.index;
  return text.slice(to, to + 3).match(BOX) ? to : null;
};

export const isTicked = (text: string, at: number) => text[at + 1]?.toLowerCase() === "x";

/** The same text with this one box the other way round. */
export const tick = (text: string, at: number) =>
  `${text.slice(0, at)}${isTicked(text, at) ? "[ ]" : "[x]"}${text.slice(at + 3)}`;

/** Whether two texts differ at most in what is ticked, so that every box still stands in its place. */
export const isSameButBoxes = (a: string, b: string) =>
  a === b || (a.length === b.length && a.replace(BOX, "[ ]") === b.replace(BOX, "[ ]"));
