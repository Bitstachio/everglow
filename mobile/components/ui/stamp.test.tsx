import { render, screen } from "@testing-library/react-native";
import inviteCopy from "@/locales/en/invite.json";
import joinCopy from "@/locales/en/join.json";
import youCopy from "@/locales/en/you.json";
import { Stamp } from "./stamp";

test("is decorative: assistive tech skips it", async () => {
  await render(<Stamp title="Join" subtitle="The roll" />);
  expect(screen.queryByText("Join")).not.toBeOnTheScreen();
  expect(screen.getByText("Join", { includeHiddenElements: true })).toBeTruthy();
});

/** The room between the ring's border and its padding, and the smallest type of the scale (docs/ui-scale.md). */
const LINE_WIDTH = 74;
const SMALLEST_TYPE = 11;

/** How wide a line is as drawn: each letter of the mono type is 0.6em wide. */
const drawn = (text: string) => {
  const { style, className, allowFontScaling } = screen.getByText(text, { includeHiddenElements: true }).props;
  const usual = className.includes("text-leader-label")
    ? { fontSize: 13.5, letterSpacing: 1.35 }
    : { fontSize: 11, letterSpacing: 0 };
  const { fontSize, letterSpacing } = { ...usual, ...style };
  return { fontSize, width: text.length * (fontSize * 0.6 + letterSpacing), allowFontScaling };
};

const { ended, closed, onHold, suspended } = inviteCopy;
const stamps = [
  ...[ended, closed, onHold, suspended].map(({ stamp, stampLine }) => [stamp, stampLine]),
  [joinCopy.open.stamp, joinCopy.open.stampBy.replace("{{organizer}}", "Mehrshad")],
  [youCopy.deleted.stamp, youCopy.deleted.stampSub],
];

test.each(stamps)("%s / %s fits inside the ring, whatever the phone's text size", async (title, subtitle) => {
  await render(<Stamp title={title} subtitle={subtitle} />);
  for (const text of [title, subtitle]) {
    const { fontSize, width, allowFontScaling } = drawn(text);
    expect(width).toBeLessThanOrEqual(LINE_WIDTH);
    expect(fontSize).toBeGreaterThanOrEqual(SMALLEST_TYPE);
    // The ring has a fixed size, so its words do too. The text beside it grows and says the same.
    expect(allowFontScaling).toBe(false);
  }
});

test("leaves out a second line that would be cut, such as a long name", async () => {
  await render(<Stamp title="Invited" subtitle="by Christopher" />);
  expect(screen.getByText("Invited", { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByText("by Christopher", { includeHiddenElements: true })).toBeNull();
});

test("a larger stamp scales its ring, and its word still fits inside", async () => {
  await render(<Stamp title="Event full" tone="pencil" size={234} />);
  const word = screen.getByText("Event full", { includeHiddenElements: true });
  const { fontSize } = word.props.style;
  // Ten letters at about 0.7em each stay within three quarters of the ring.
  expect(fontSize * 0.7 * "Event full".length).toBeLessThanOrEqual(234 * 0.75);
  expect(fontSize).toBeGreaterThan(20);
  expect(word.props.className).not.toContain("text-leader-label");
});
