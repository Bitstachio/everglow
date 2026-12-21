import { renderWithI18n } from "@/testing/render";
import { screen } from "@testing-library/react-native";
import { RemovePersonDialog } from "./remove-person-dialog";

const open = (frameCount: number, reportedFrame = false) =>
  renderWithI18n(
    <RemovePersonDialog
      name="Grace Hopper"
      frameCount={frameCount}
      reportedFrame={reportedFrame}
      onConfirm={jest.fn()}
      onCancel={jest.fn()}
    />,
  );

test.each([
  ["their only photo", 1, false, "What about their photo?"],
  ["the one left beside the reported one", 2, true, "What about their other photo?"],
])("the choices speak of one photo as it: %s", async (_, frameCount, reportedFrame, title) => {
  await open(frameCount, reportedFrame);
  expect(screen.getByRole("header", { name: title })).toBeOnTheScreen();
  expect(screen.getByText("Keep their photo")).toBeOnTheScreen();
  expect(screen.getByText("It stays in the event, still signed by Grace")).toBeOnTheScreen();
  expect(screen.getByText("Delete it too")).toBeOnTheScreen();
  expect(screen.getByText("It’s removed for everyone")).toBeOnTheScreen();
});

test("the choices speak of several photos as them", async () => {
  await open(12);
  expect(screen.getByRole("header", { name: "What about their 12 photos?" })).toBeOnTheScreen();
  expect(screen.getByText("Keep their photos")).toBeOnTheScreen();
  expect(screen.getByText("They stay in the event, still signed by Grace")).toBeOnTheScreen();
  expect(screen.getByText("Delete them too")).toBeOnTheScreen();
  expect(screen.getByText("All 12 are removed for everyone")).toBeOnTheScreen();
});
