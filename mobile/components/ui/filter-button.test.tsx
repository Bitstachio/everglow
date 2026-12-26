import { render, screen } from "@testing-library/react-native";
import { MaxTextScale } from "@/constants/text-scale";
import { FilterButton } from "./filter-button";

test.each([false, true])("shows its word, with a filter on: %s", async (active) => {
  const label = active ? "Filter · On" : "Filter";
  await render(<FilterButton label={label} accessibilityLabel="Filter" active={active} onPress={jest.fn()} />);
  expect(screen.getByText(label)).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Filter", selected: active })).toBeOnTheScreen();
});

test("as an icon it has no word, until a filter is on", async () => {
  const icon = (active: boolean) => (
    <FilterButton iconOnly label="On" accessibilityLabel="Filter" active={active} onPress={jest.fn()} />
  );
  await render(icon(false));
  expect(screen.queryByText("On")).not.toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Filter", selected: false })).toBeOnTheScreen();

  await screen.rerender(icon(true));
  // Beside a title, so it grows no larger than that title does.
  expect(screen.getByText("On")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.titleRow);
  expect(screen.getByRole("button", { name: "Filter", selected: true })).toBeOnTheScreen();
});
