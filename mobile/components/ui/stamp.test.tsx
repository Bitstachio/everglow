import { render, screen } from "@testing-library/react-native";
import { Stamp } from "./stamp";

test("is decorative: assistive tech skips it", async () => {
  await render(<Stamp title="Join" subtitle="The roll" />);
  expect(screen.queryByText("Join")).not.toBeOnTheScreen();
  expect(screen.getByText("Join", { includeHiddenElements: true })).toBeTruthy();
});

test("keeps each line on one line inside the ring", async () => {
  await render(<Stamp title="Suspended" subtitle="No new guests" />);
  for (const text of ["Suspended", "No new guests"]) {
    const line = screen.getByText(text, { includeHiddenElements: true });
    expect(line.props.numberOfLines).toBe(1);
    expect(line.props.adjustsFontSizeToFit).toBe(true);
  }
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

test("scales down a long title or subtitle on the default ring so nothing truncates", async () => {
  await render(<Stamp title="Suspended" subtitle="No new guests" />);

  const title = screen.getByText("Suspended", { includeHiddenElements: true });
  expect(title.props.style?.fontSize * 0.7 * "Suspended".length).toBeLessThanOrEqual(96 * 0.75);
  expect(title.props.className).not.toContain("text-leader-label");

  const subtitle = screen.getByText("No new guests", { includeHiddenElements: true });
  expect(subtitle.props.style?.fontSize * 0.6 * "No new guests".length).toBeLessThanOrEqual(96 * 0.75);
  expect(subtitle.props.className).not.toContain("text-frame-label");
});

test("keeps short words at the default ring's standard type classes", async () => {
  await render(<Stamp title="Closed" subtitle="Account" />);

  const title = screen.getByText("Closed", { includeHiddenElements: true });
  expect(title.props.style).toBeUndefined();
  expect(title.props.className).toContain("text-leader-label");

  const subtitle = screen.getByText("Account", { includeHiddenElements: true });
  expect(subtitle.props.style).toBeUndefined();
  expect(subtitle.props.className).toContain("text-frame-label");
});
