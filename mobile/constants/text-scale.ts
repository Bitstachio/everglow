/**
 * How far text follows the phone's text size where it stands beside controls it
 * can't push away. Everywhere else it grows without a limit and wraps.
 */
export const MaxTextScale = {
  /** One line with a fixed place for each thing, such as a top bar, "Save all" or a row of the invite. */
  bar: 1.4,
  /** A section's title with buttons beside it: twice the size, so that it never breaks inside a word. */
  titleRow: 2,
  /** A screen's own title, and an address in a settings row: "Everyone’s" and our own address still fit a line of a 360 wide phone. */
  title: 1.9,
  /** An event's name where it's the biggest text of the screen: "Engagement" still fits a line of a 360 wide phone. */
  bigName: 1.35,
  /** The small line at the top of a dialog: often a long name, and the question and the choices need the room. */
  dialogEdge: 1.35,
  /** A button's label: twice the size, so that a word such as "Event" stays whole in half a row. Its lines aren't limited. */
  button: 2,
  /** The word in the round button that adds photos: "On hold", one word per line, still fits inside the circle. */
  shutterWord: 1.3,
} as const;
