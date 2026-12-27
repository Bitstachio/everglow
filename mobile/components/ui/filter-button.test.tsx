import { render, screen } from "@testing-library/react-native";
import { MaxTextScale } from "@/constants/text-scale";
import { FilterButton } from "./filter-button";

test("an icon without a word, until a filter is on", async () => {
  const icon = (active: boolean) => (
    <FilterButton label="On" accessibilityLabel="Filter" active={active} onPress={jest.fn()} />
  );
  await render(icon(false));
  expect(screen.queryByText("On")).not.toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Filter", selected: false })).toBeOnTheScreen();

  await screen.rerender(icon(true));
  // Beside a title, so it grows no larger than that title does.
  expect(screen.getByText("On")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.titleRow);
  expect(screen.getByRole("button", { name: "Filter", selected: true })).toBeOnTheScreen();
});
