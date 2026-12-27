import { renderWithI18n } from "@/testing/render";
import { renderInSheet } from "@/testing/render-in-sheet";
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
  expect(screen.getByText("Everyone keeps it until the event closes")).toBeOnTheScreen();
  expect(screen.getByText("Delete it too")).toBeOnTheScreen();
  expect(screen.getByText("It’s removed for everyone")).toBeOnTheScreen();
});

test("the choices speak of several photos as them", async () => {
  await open(12);
  expect(screen.getByRole("header", { name: "What about their 12 photos?" })).toBeOnTheScreen();
  expect(screen.getByText("Keep their photos")).toBeOnTheScreen();
  expect(screen.getByText("Everyone keeps them until the event closes")).toBeOnTheScreen();
  expect(screen.getByText("Delete them too")).toBeOnTheScreen();
  expect(screen.getByText("All 12 are removed for everyone")).toBeOnTheScreen();
});

test.each([
  ["no photos", 0, false],
  ["photos", 12, false],
  ["a reported photo and others", 3, true],
])("says they leave now and who can let them back in: %s", async (_, frameCount, reportedFrame) => {
  await open(frameCount, reportedFrame);
  expect(screen.getByText("They leave the event now. Only an organizer can let them back in.")).toBeOnTheScreen();
});

test("a report on their only photo says it all in one line", async () => {
  await open(1, true);
  expect(
    screen.getByText(
      "They leave the event now, and the reported photo is removed. Only an organizer can let them back in.",
    ),
  ).toBeOnTheScreen();
  expect(screen.queryByText("They leave the event now. Only an organizer can let them back in.")).toBeNull();
});

test("in a sheet, Remove and Cancel stay in view while the choices scroll", async () => {
  const { body, footer } = await renderInSheet(
    <RemovePersonDialog name="Grace Hopper" frameCount={12} onConfirm={jest.fn()} onCancel={jest.fn()} />,
  );

  expect(footer.getByRole("button", { name: "Remove Grace" })).toBeOnTheScreen();
  expect(footer.getByRole("button", { name: "Cancel" })).toBeOnTheScreen();
  expect(body.getAllByRole("radio")).toHaveLength(2);
  expect(body.queryByRole("button")).toBeNull();
});
