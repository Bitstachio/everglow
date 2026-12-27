import { MaxTextScale } from "@/constants/text-scale";
import { titleRoom } from "@/lib/title-room";
import { render, screen } from "@testing-library/react-native";
import { Platform } from "react-native";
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

test.each([
  { variant: "screen", stopsAt: MaxTextScale.title },
  { variant: "slip", stopsAt: MaxTextScale.title },
  { variant: "roll", stopsAt: MaxTextScale.title },
  { variant: "event", stopsAt: MaxTextScale.bigName },
] as const)("a $variant title stops growing before a word breaks in two", async ({ variant, stopsAt }) => {
  await render(<Display variant={variant}>Delete your account?</Display>);
  expect(screen.getByText("Delete your account?")).toHaveProp("maxFontSizeMultiplier", stopsAt);
});

test("a page can set its title's own limit", async () => {
  await render(<Display maxFontSizeMultiplier={MaxTextScale.bar}>October</Display>);
  expect(screen.getByText("October")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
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

test("on Android, titles and the wordmark have room for their tails", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  await render(
    <>
      <Display>Paste a message?</Display>
      <Wordmark />
    </>,
  );
  const room = titleRoom();
  jest.restoreAllMocks();
  expect(room).toBeDefined();
  expect(screen.getByText("Paste a message?")).toHaveStyle(room!);
  expect(screen.getByText("Everglow")).toHaveStyle(room!);
});
