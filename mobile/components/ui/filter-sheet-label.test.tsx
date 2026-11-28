import { render, screen } from "@testing-library/react-native";
import { FilterSheetLabel } from "./filter-sheet-label";
import { EdgePrint } from "./edge-print";

test("uses the same edge-print type as a bare EdgePrint section label", async () => {
  await render(
    <>
      <FilterSheetLabel>Status</FilterSheetLabel>
      <EdgePrint>Role</EdgePrint>
    </>,
  );
  expect(screen.getByText("Status").props.className).toBe(screen.getByText("Role").props.className);
});
