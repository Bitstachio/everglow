import { fireEvent, render, screen } from "@testing-library/react-native";
import { FilterSheetLabel } from "./filter-sheet-label";
import { FilterSheetRow } from "./filter-sheet-row";

test("puts the filter label on the left in FilterSheetLabel type", async () => {
  const onPress = jest.fn();
  await render(
    <>
      <FilterSheetLabel>Status</FilterSheetLabel>
      <FilterSheetRow label="Added by" value="Anyone" onPress={onPress} />
    </>,
  );
  const section = screen.getByText("Status").props.className as string;
  const rowLabel = screen.getByText("Added by").props.className as string;
  // Layout classes may differ; the type tokens stay shared.
  for (const token of ["font-mono", "uppercase", "text-edge-print", "text-edge"]) {
    expect(section).toContain(token);
    expect(rowLabel).toContain(token);
  }
  fireEvent.press(screen.getByRole("button", { name: "Added by, Anyone" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});
