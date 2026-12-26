import { render, screen, userEvent } from "@testing-library/react-native";
import { IconButton } from "./icon-button";
import { Text } from "react-native";

test("forwards presses with the accessibility label", async () => {
  const onPress = jest.fn();
  await render(
    <IconButton accessibilityLabel="Close" onPress={onPress}>
      <Text>×</Text>
    </IconButton>,
  );
  await userEvent.setup().press(screen.getByRole("button", { name: "Close" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("honors disabled", async () => {
  const onPress = jest.fn();
  await render(
    <IconButton accessibilityLabel="Close" disabled onPress={onPress}>
      <Text>×</Text>
    </IconButton>,
  );
  expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
  await userEvent.setup().press(screen.getByRole("button", { name: "Close" }));
  expect(onPress).not.toHaveBeenCalled();
});

test("a dot marks what waits behind it without taking any room or the press", async () => {
  const button = (dot: boolean) => (
    <IconButton accessibilityLabel="More" dot={dot} onPress={jest.fn()}>
      <Text>…</Text>
    </IconButton>
  );
  await render(button(false));
  const classes = screen.getByRole("button", { name: "More" }).props.className;
  expect(screen.queryByTestId("icon-button-dot")).toBeNull();

  await screen.rerender(button(true));
  expect(screen.getByRole("button", { name: "More" })).toHaveProp("className", classes);
  const dot = screen.getByTestId("icon-button-dot");
  expect(dot).toHaveProp("className", expect.stringContaining("absolute"));
  expect(dot).toHaveProp("className", expect.stringContaining("bg-attention"));
  expect(dot).toHaveProp("pointerEvents", "none");
});

test("accepts the paper tone used on the envelope", async () => {
  const onPress = jest.fn();
  await render(
    <IconButton accessibilityLabel="Close" tone="paper" onPress={onPress}>
      <Text>×</Text>
    </IconButton>,
  );
  await userEvent.setup().press(screen.getByRole("button", { name: "Close" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});
