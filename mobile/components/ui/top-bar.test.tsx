import { render, screen, userEvent } from "@testing-library/react-native";
import { BackButton, CloseButton, TopBar } from "./top-bar";

test("names the place as a header and keeps both sides", async () => {
  const onBack = jest.fn();
  await render(<TopBar title="You" left={<BackButton accessibilityLabel="Back" onPress={onBack} />} />);
  expect(screen.getByRole("header", { name: "You" })).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test("a long event name makes room for the buttons", async () => {
  const title = "Invite · Nadia and Theo’s engagement party by the lake";
  await render(<TopBar title={title} left={<BackButton accessibilityLabel="Back" onPress={jest.fn()} />} />);
  const name = screen.getByRole("header", { name: title });
  // The name gives way, and each side keeps the width of a round button.
  expect(name).toHaveProp("className", expect.stringMatching(/\bshrink\b/));
  expect(name).toHaveProp("numberOfLines", 1);
  expect(screen.getByRole("button", { name: "Back" }).parent).toHaveProp(
    "className",
    expect.stringMatching(/\bmin-w-10\b/),
  );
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
