import { MaxTextScale } from "@/constants/text-scale";
import { render, screen, userEvent } from "@testing-library/react-native";
import { View } from "react-native";
import { Chip } from "./chip";

test("renders the label and forwards presses", async () => {
  const onPress = jest.fn();
  await render(<Chip label="Filters" onPress={onPress} />);
  await userEvent.setup().press(screen.getByRole("button", { name: "Filters" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("exposes selected state", async () => {
  await render(<Chip label="Organizer" selected variant="soft" onPress={jest.fn()} />);
  expect(screen.getByRole("button", { name: "Organizer" })).toHaveProp("accessibilityState", {
    selected: true,
    disabled: false,
  });
});

test("renders a leading icon", async () => {
  await render(<Chip label="Filters" icon={<View testID="chip-icon" />} onPress={jest.fn()} />);
  expect(screen.getByTestId("chip-icon")).toBeOnTheScreen();
});

test("dims while a finger is on it", async () => {
  await render(<Chip label="Filters" onPress={jest.fn()} />);
  expect(screen.getByRole("button", { name: "Filters" })).toHaveProp("className", expect.stringContaining("active:"));
});

test("uses a minimum height with vertical padding so large system text does not clip", async () => {
  await render(<Chip label="Filters" onPress={jest.fn()} />);
  const classes = String(screen.getByRole("button", { name: "Filters" }).props.className ?? "").split(/\s+/);
  expect(classes).toContain("min-h-11");
  expect(classes).toContain("py-2");
  expect(classes).not.toContain("h-11");
});

test("its word stops growing at twice the size, so the longest one stays inside the chip", async () => {
  await render(<Chip label="Participant" onPress={jest.fn()} />);
  expect(screen.getByText("Participant")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.titleRow);
});
