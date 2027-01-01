import { renderWithI18n } from "@/testing/render";
import { renderInSheet } from "@/testing/render-in-sheet";
import { screen, userEvent } from "@testing-library/react-native";
import type { InviteState } from "../lib/invite-status";
import { useState, type ComponentProps } from "react";
import type { MemberPhotos } from "../types";
import { RemovePersonDialog as Dialog } from "./remove-person-dialog";

/** The screen keeps the choice. */
const RemovePersonDialog = (props: Omit<ComponentProps<typeof Dialog>, "photos" | "onPickPhotos">) => {
  const [photos, setPhotos] = useState<MemberPhotos>("KEEP");
  return <Dialog {...props} photos={photos} onPickPhotos={setPhotos} />;
};

const open = (photoCount: number | null, reportedFrame = false, joining?: InviteState) =>
  renderWithI18n(
    <RemovePersonDialog
      name="Grace Hopper"
      photoCount={photoCount}
      reportedFrame={reportedFrame}
      joining={joining}
      onConfirm={jest.fn()}
      onCancel={jest.fn()}
    />,
  );

test.each([
  ["their only photo", 1, false, "What about their photo?"],
  ["the one left beside the reported one", 2, true, "What about their other photo?"],
])("the choices speak of one photo as it: %s", async (_, photoCount, reportedFrame, title) => {
  await open(photoCount, reportedFrame);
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
])("says they leave now and where to let them back in: %s", async (_, photoCount, reportedFrame) => {
  await open(photoCount, reportedFrame);
  expect(screen.getByText("They leave the event now. Organizers can let them back in from People.")).toBeOnTheScreen();
});

test("a report on their only photo says it all in one line", async () => {
  await open(1, true);
  expect(
    screen.getByText(
      "They leave the event now, and the reported photo is removed. Organizers can let them back in from People.",
    ),
  ).toBeOnTheScreen();
  expect(screen.queryByText("They leave the event now. Organizers can let them back in from People.")).toBeNull();
});

test.each([
  ["a person", 0, false, "They leave the event now. It has closed, so they can’t join again."],
  [
    "a report on their only photo",
    1,
    true,
    "They leave the event now, and the reported photo is removed. The event has closed, so they can’t join again.",
  ],
])("in a closed event it doesn't promise a way back: %s", async (_, photoCount, reportedFrame, body) => {
  await open(photoCount, reportedFrame, "closed");
  expect(screen.getByText(body)).toBeOnTheScreen();
  expect(screen.queryByText(/let them back in/)).toBeNull();
});

test.each([
  ["a person", 0, false, "They leave the event now. It has ended, so they can’t join again."],
  [
    "a report on their only photo",
    1,
    true,
    "They leave the event now, and the reported photo is removed. The event has ended, so they can’t join again.",
  ],
])("in an event that was ended it doesn't promise a way back: %s", async (_, photoCount, reportedFrame, body) => {
  await open(photoCount, reportedFrame, "ended");
  expect(screen.getByText(body)).toBeOnTheScreen();
});

test.each([
  ["no photos", 0, false, "They leave the event now."],
  ["photos", 12, false, "They leave the event now."],
  ["a report on their only photo", 1, true, "They leave the event now, and the reported photo is removed."],
])("while the event is on hold it doesn't send anyone to People: %s", async (_, photoCount, reportedFrame, body) => {
  await open(photoCount, reportedFrame, "onHold");
  expect(screen.getByText(body)).toBeOnTheScreen();
  expect(screen.queryByText(/let them back in/)).toBeNull();
});

test("in a sheet, Remove and Cancel stay in view while the choices scroll", async () => {
  const { body, footer } = await renderInSheet(
    <RemovePersonDialog name="Grace Hopper" photoCount={12} onConfirm={jest.fn()} onCancel={jest.fn()} />,
  );

  expect(footer.getByRole("button", { name: "Remove Grace" })).toBeOnTheScreen();
  expect(footer.getByRole("button", { name: "Cancel" })).toBeOnTheScreen();
  expect(body.getAllByRole("radio")).toHaveLength(2);
  expect(body.queryByRole("button")).toBeNull();
});

test.each([
  ["from People", false, "What about their photos?"],
  ["from a report on one of them", true, "What about their other photos?"],
])("asks without a number when the count isn't known, %s", async (_, reportedFrame, title) => {
  await open(null, reportedFrame);

  expect(screen.getByRole("header", { name: title })).toBeOnTheScreen();
  expect(screen.getByRole("radio", { name: /^Keep their photos/ })).toBeOnTheScreen();
  expect(screen.getByRole("radio", { name: "Delete them too. They’re removed for everyone" })).toBeOnTheScreen();
});

test.each([
  ["they have none", 0, false],
  ["they have only the reported one", 1, true],
])("deletes nothing it no longer asks about: chosen while unknown, then %s", async (_, photoCount, reportedFrame) => {
  const onConfirm = jest.fn();
  const dialog = (count: number | null) => (
    <RemovePersonDialog
      name="Grace Hopper"
      photoCount={count}
      reportedFrame={reportedFrame}
      onConfirm={onConfirm}
      onCancel={jest.fn()}
    />
  );
  const { rerender } = await renderWithI18n(dialog(null));
  const user = userEvent.setup();
  await user.press(screen.getByRole("radio", { name: /^Delete them too/ }));
  await rerender(dialog(photoCount));

  expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Remove Grace" }));
  expect(onConfirm).toHaveBeenCalledWith("KEEP");
});

test("deletes nothing when a review starts while the choice is open", async () => {
  const onConfirm = jest.fn();
  const dialog = (photosStay: boolean) => (
    <RemovePersonDialog
      name="Grace Hopper"
      photoCount={12}
      joining="onHold"
      photosStay={photosStay}
      onConfirm={onConfirm}
      onCancel={jest.fn()}
    />
  );
  const { rerender } = await renderWithI18n(dialog(false));
  const user = userEvent.setup();
  await user.press(screen.getByRole("radio", { name: /^Delete them too/ }));
  await rerender(dialog(true));

  expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
  expect(screen.getByText("They leave the event now. Their photos stay in the event.")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Remove Grace" }));
  expect(onConfirm).toHaveBeenCalledWith("KEEP");
});

test("doesn't speak of photos that stay when they have none", async () => {
  await renderWithI18n(
    <RemovePersonDialog
      name="Grace Hopper"
      photoCount={0}
      joining="onHold"
      photosStay
      onConfirm={jest.fn()}
      onCancel={jest.fn()}
    />,
  );
  expect(screen.getByText("They leave the event now.")).toBeOnTheScreen();
});
