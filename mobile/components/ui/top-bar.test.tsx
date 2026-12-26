import { MaxTextScale } from "@/constants/text-scale";
import { fireEvent, render, screen, userEvent } from "@testing-library/react-native";
import { Text } from "react-native";
import { BackButton, CloseButton, TopBar } from "./top-bar";

const layout = (width: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width, height: 40 } } });

test("names the place as a header and keeps both sides", async () => {
  const onBack = jest.fn();
  await render(<TopBar title="You" left={<BackButton accessibilityLabel="Back" onPress={onBack} />} />);
  expect(screen.getByRole("header", { name: "You" })).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test("a long title stays on one line between the sides", async () => {
  const title = "Invite · Nadia and Theo’s engagement party by the lake";
  await render(<TopBar title={title} left={<BackButton accessibilityLabel="Back" onPress={jest.fn()} />} />);
  expect(screen.getByRole("header", { name: title })).toHaveProp("numberOfLines", 1);
  expect(screen.getByRole("header", { name: title })).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
});

test("both sides take the width of the wider control", async () => {
  await render(
    <TopBar
      title="3 marked · organizer"
      left={<Text>Cancel</Text>}
      right={<BackButton accessibilityLabel="Back" onPress={jest.fn()} />}
    />,
  );

  await fireEvent(screen.getByTestId("top-bar-start-measure"), "layout", layout(88));
  await fireEvent(screen.getByTestId("top-bar-end-measure"), "layout", layout(40));

  expect(screen.getByTestId("top-bar-start")).toHaveStyle({ width: 88 });
  expect(screen.getByTestId("top-bar-end")).toHaveStyle({ width: 88 });
});

test("an empty side still matches the control on the other side", async () => {
  await render(<TopBar title="You" left={<BackButton accessibilityLabel="Back" onPress={jest.fn()} />} />);

  await fireEvent(screen.getByTestId("top-bar-start-measure"), "layout", layout(40));
  await fireEvent(screen.getByTestId("top-bar-end-measure"), "layout", layout(0));

  expect(screen.getByTestId("top-bar-start")).toHaveStyle({ width: 40 });
  expect(screen.getByTestId("top-bar-end")).toHaveStyle({ width: 40 });
});

test("close on paper uses the shared chrome tone", async () => {
  const onClose = jest.fn();
  await render(
    <TopBar tone="paper" left={<CloseButton accessibilityLabel="Close" onPress={onClose} tone="paper" />} />,
  );
  await userEvent.setup().press(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a disabled close button can't be pressed", async () => {
  const onPress = jest.fn();
  await render(<CloseButton accessibilityLabel="Close" onPress={onPress} disabled />);
  expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
});

test("a disabled back button can't be pressed", async () => {
  const onPress = jest.fn();
  await render(<BackButton accessibilityLabel="Back" onPress={onPress} disabled />);
  const button = screen.getByRole("button", { name: "Back" });
  expect(button).toBeDisabled();
  await userEvent.setup().press(button);
  expect(onPress).not.toHaveBeenCalled();
});

test("grows vertically instead of clipping scaled controls", async () => {
  await render(<TopBar title="You" left={<BackButton accessibilityLabel="Back" onPress={jest.fn()} />} />);
  const bar = screen.getByTestId("top-bar-start").parent;
  expect(bar).toHaveProp("className", expect.stringContaining("min-h-14"));
  expect(bar).not.toHaveProp("className", expect.stringMatching(/(^| )h-/));
});
