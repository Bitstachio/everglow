import { MaxTextScale } from "@/constants/text-scale";
import { renderWithI18n } from "@/testing/render";
import { screen } from "@testing-library/react-native";
import { GallerySelectionBar, GalleryUnsaved, SaveEventDialog } from "./gallery-controls";

test.each([
  [1, "Save this photo?", /^It goes to your phone’s photos\./],
  [3, "Save 3 photos?", /^They go to your phone’s photos\./],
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

test("including your own photos reacts while pressed", async () => {
  await renderWithI18n(
    <SaveEventDialog
      count={3}
      ownCount={2}
      includeMine={false}
      onToggle={jest.fn()}
      onCancel={jest.fn()}
      onSave={jest.fn()}
    />,
  );
  expect(screen.getByRole("checkbox")).toHaveProp("className", expect.stringContaining("active:"));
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

test("while selecting, the three actions stop growing before one leaves the screen", async () => {
  await renderWithI18n(
    <GallerySelectionBar
      count={128}
      deleteCount={128}
      busy={false}
      onSave={jest.fn()}
      onShare={jest.fn()}
      onDelete={jest.fn()}
    />,
  );
  for (const words of ["Save 128", "Share", "Delete 128"]) {
    expect(screen.getByText(words)).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
  }
});

test("trying the unsaved photos again leaves room for the button that closes it", async () => {
  await renderWithI18n(<GalleryUnsaved count={12} onRetry={jest.fn()} onDismiss={jest.fn()} />);
  expect(screen.getByText("Retry 12 unsaved")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
});
