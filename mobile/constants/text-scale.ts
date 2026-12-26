/**
 * How far text follows the phone's text size where it stands beside controls it
 * can't push away. Everywhere else it grows without a limit and wraps.
 */
export const MaxTextScale = {
  /** One line in a bar with a fixed place for each thing, such as the app's name or "Save all". */
  bar: 1.4,
  /** A section's title with buttons beside it: twice the size, so that it never breaks inside a word. */
  titleRow: 2,
} as const;
