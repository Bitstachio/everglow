import { renderWithI18n } from "@/testing/render";
import { screen } from "@testing-library/react-native";
import { SaveEventDialog } from "./gallery-controls";

test.each([
  [1, "Save this photo?", /^It goes to Photos\./],
  [3, "Save 3 photos?", /^They go to Photos\./],
])("says where %s go in words that fit the count", async (count, title, body) => {
  await renderWithI18n(
    <SaveEventDialog
      count={count}
      ownCount={0}
      includeMine={false}
      onToggle={jest.fn()}
      onCancel={jest.fn()}
      onSave={jest.fn()}
    />,
  );
  expect(screen.getByRole("header", { name: title })).toBeOnTheScreen();
  expect(screen.getByText(body)).toBeOnTheScreen();
});

test("allows the checkbox label to wrap inside the row under large system text", async () => {
  await renderWithI18n(
    <SaveEventDialog
      count={3}
      ownCount={2}
      includeMine={true}
      onToggle={jest.fn()}
      onCancel={jest.fn()}
      onSave={jest.fn()}
    />,
  );
  const label = screen.getByText("Include 2 you added");
  const classes = String(label.props.className ?? "").split(/\s+/);
  expect(classes).toContain("flex-1");
});
