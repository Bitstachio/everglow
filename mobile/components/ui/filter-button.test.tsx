import { fireEvent, render, screen } from "@testing-library/react-native";
import { FilterButton } from "./filter-button";

test("renders the label and forwards presses", async () => {
  const onPress = jest.fn();
  await render(<FilterButton label="Filter" onPress={onPress} />);
  await fireEvent.press(screen.getByRole("button", { name: "Filter" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("keeps a stable accessibility label and exposes selected state when active", async () => {
  await render(<FilterButton label="Filter · On" accessibilityLabel="Filter" active onPress={jest.fn()} />);
  const button = screen.getByRole("button", { name: "Filter" });
  expect(screen.getByText("Filter · On")).toBeOnTheScreen();
  expect(button).toHaveProp("accessibilityState", { selected: true });
});

test("uses a minimum height with vertical padding so larger text is not clipped", async () => {
  await render(<FilterButton label="Filter" onPress={jest.fn()} />);
  const button = screen.getByRole("button", { name: "Filter" });
  expect(button).toHaveProp("className", expect.stringMatching(/(^| )min-h-9( |$)/));
  expect(button).toHaveProp("className", expect.stringMatching(/(^| )py-1\.5( |$)/));
  expect(button).not.toHaveProp("className", expect.stringMatching(/(^| )h-/));
});
