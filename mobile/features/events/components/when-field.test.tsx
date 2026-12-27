import { render, screen, userEvent } from "@testing-library/react-native";
import { WhenField } from "./when-field";

test("renders the heading and date, and forwards presses", async () => {
  const onPress = jest.fn();
  await render(
    <WhenField
      testID="when-field"
      heading="When"
      when="Sat, 7 Nov"
      accessibilityLabel="Event date: Sat, 7 Nov"
      onPress={onPress}
    />,
  );
  expect(screen.getByText("When")).toBeOnTheScreen();
  expect(screen.getByText("Sat, 7 Nov")).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Event date: Sat, 7 Nov" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("uses a minimum height rather than a fixed height so large system text does not clip", async () => {
  await render(
    <WhenField
      testID="when-field"
      heading="When"
      when="Sat, 7 Nov"
      accessibilityLabel="Event date: Sat, 7 Nov"
      onPress={jest.fn()}
    />,
  );
  const button = screen.getByRole("button", { name: "Event date: Sat, 7 Nov" });
  expect(button).toHaveStyle({ minHeight: 56 });
  expect(button.props.style).not.toEqual(expect.objectContaining({ height: 56 }));
  expect(String(button.props.className ?? "").split(/\s+/)).toContain("py-2");
});
