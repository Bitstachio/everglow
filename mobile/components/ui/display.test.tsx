import { render, screen } from "@testing-library/react-native";
import { Display, Wordmark } from "./display";

test("renders a screen title as a header, with its dim second line", async () => {
  await render(<Display dim="are in use.">Both events</Display>);
  expect(screen.getByRole("header")).toHaveTextContent("Both events\nare in use.");
  expect(screen.getByText("are in use.")).toHaveProp("className", expect.stringContaining("text-text-2"));
});

test("on paper, the title and its dim line are printed in ink", async () => {
  await render(
    <Display variant="slip" tone="paper" dim="the invite.">
      Couldn’t open
    </Display>,
  );
  const title = screen.getByRole("header");
  expect(title).toHaveProp("className", expect.stringContaining("text-paper-ink"));
  expect(title).not.toHaveProp("className", expect.stringContaining("text-text"));
  expect(screen.getByText("the invite.")).toHaveProp("className", "text-paper-ink-2");
});

test("a roll name on Home is not a header", async () => {
  await render(<Display variant="roll">Nadia turns 30</Display>);
  expect(screen.queryByRole("header")).not.toBeOnTheScreen();
  expect(screen.getByText("Nadia turns 30")).toHaveProp("className", expect.stringContaining("text-title-roll"));
});

test("the wordmark is the name alone", async () => {
  await render(<Wordmark />);
  expect(screen.getByRole("header")).toHaveTextContent("Everglow");
});

test("on paper the wordmark is printed in ink", async () => {
  await render(<Wordmark tone="paper" />);
  const name = screen.getByRole("header");
  expect(name).toHaveProp("className", expect.stringContaining("text-paper-ink"));
  expect(name).not.toHaveProp("className", expect.stringContaining("text-text"));
});
