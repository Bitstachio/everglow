import { MaxTextScale } from "@/constants/text-scale";
import { renderWithI18n } from "@/testing/render";
import { renderInSheet } from "@/testing/render-in-sheet";
import { screen, userEvent } from "@testing-library/react-native";
import { LeaveEventDialog } from "./leave-event-dialog";

const props = {
  rollTitle: "Sam & Jo’s wedding",
  photoCount: 12,
  invite: "open" as const,
  countsAsYours: false,
  photos: "KEEP" as const,
  error: null,
  isLeaving: false,
  onChoose: jest.fn(),
  onConfirm: jest.fn(),
  onStay: jest.fn(),
};

beforeEach(() => jest.clearAllMocks());

test("asks what happens to the frames you added, with leaving them selected", async () => {
  await renderWithI18n(<LeaveEventDialog {...props} />);

  expect(screen.getByText("Leave Sam & Jo’s wedding")).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: "What about your 12 photos?" })).toBeOnTheScreen();
  expect(screen.getByRole("radio", { name: /Leave them in the event/, checked: true })).toBeOnTheScreen();
  expect(screen.getByRole("radio", { name: /Delete them/, checked: false })).toBeOnTheScreen();
  expect(screen.getByText("All 12 are deleted for everyone. This can’t be undone.")).toBeOnTheScreen();
  expect(screen.getByText("You can join again with an invite link.")).toBeOnTheScreen();

  const user = userEvent.setup();
  await user.press(screen.getByRole("radio", { name: /Delete them/ }));
  expect(props.onChoose).toHaveBeenCalledWith("DELETE");
  await user.press(screen.getByRole("button", { name: "Stay" }));
  expect(props.onStay).toHaveBeenCalledTimes(1);
  expect(props.onConfirm).not.toHaveBeenCalled();
});

test("says which frames go in words that fit the count", async () => {
  const view = await renderWithI18n(<LeaveEventDialog {...props} photoCount={1} />);
  expect(screen.getByRole("header", { name: "What about your photo?" })).toBeOnTheScreen();
  expect(
    screen.getByRole("radio", { name: "Leave it in the event. Everyone keeps it until the event closes" }),
  ).toBeOnTheScreen();
  expect(screen.getByRole("radio", { name: /^Delete it/ })).toBeOnTheScreen();
  expect(screen.getByText("It’s deleted for everyone. This can’t be undone.")).toBeOnTheScreen();

  await view.rerender(<LeaveEventDialog {...props} photoCount={2} />);
  expect(screen.getByRole("header", { name: "What about your 2 photos?" })).toBeOnTheScreen();
  expect(screen.getByText("Both are deleted for everyone. This can’t be undone.")).toBeOnTheScreen();
});

test("asks without a number when the count isn't known", async () => {
  await renderWithI18n(<LeaveEventDialog {...props} photoCount={null} />);

  expect(screen.getByRole("header", { name: "What about your photos?" })).toBeOnTheScreen();
  expect(
    screen.getByRole("radio", { name: "Leave them in the event. Everyone keeps them until the event closes" }),
  ).toBeOnTheScreen();
  expect(
    screen.getByRole("radio", { name: "Delete them. They’re deleted for everyone. This can’t be undone." }),
  ).toBeOnTheScreen();
});

test("a roll with no frames of yours, or a closed roll, does not ask", async () => {
  const view = await renderWithI18n(<LeaveEventDialog {...props} photoCount={0} />);
  expect(screen.getByRole("header", { name: "Leave Sam & Jo’s wedding?" })).toBeOnTheScreen();
  expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
  expect(screen.getByText("You can join again with an invite link.")).toBeOnTheScreen();

  await view.rerender(<LeaveEventDialog {...props} invite="closed" photoCount={12} />);
  expect(screen.getByText("It has closed, so you can’t join it again.")).toBeOnTheScreen();
  expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
});

test("an event that was ended still has your photos, so it asks, and offers no way back", async () => {
  await renderWithI18n(<LeaveEventDialog {...props} invite="ended" photoCount={12} />);
  expect(screen.getAllByRole("radio")).toHaveLength(2);
  expect(screen.getByText("It has ended, so you can’t join it again.")).toBeOnTheScreen();
});

test("a refusal stays on the slip with the choice you made", async () => {
  await renderWithI18n(
    <LeaveEventDialog
      {...props}
      photos="DELETE"
      error="Every event needs an organizer. Make one more person an organizer, then try again."
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Every event needs an organizer. Make one more person an organizer, then try again.",
  );
  expect(screen.getByRole("radio", { name: /Delete them/, checked: true })).toBeOnTheScreen();
});

test.each([
  ["on hold", "onHold" as const, "You can’t join again while Everglow is reviewing it."],
  ["suspended", "suspended" as const, "You can’t join again while it’s suspended."],
])("an event %s doesn't promise a way back, with or without photos", async (_, invite, words) => {
  const view = await renderWithI18n(<LeaveEventDialog {...props} invite={invite} />);
  expect(screen.getByText(words)).toBeOnTheScreen();
  expect(screen.queryByText(/You can join again/)).toBeNull();

  await view.rerender(<LeaveEventDialog {...props} invite={invite} photoCount={0} />);
  expect(screen.getByText(words)).toBeOnTheScreen();
  expect(screen.queryByText(/You can join again|photo/)).toBeNull();
});

test("an event you created says it still counts as yours, with or without photos", async () => {
  const words = "You can join again with an invite link. It still counts as one of your events until it ends.";
  const view = await renderWithI18n(<LeaveEventDialog {...props} countsAsYours />);
  expect(screen.getByText(words)).toBeOnTheScreen();

  await view.rerender(<LeaveEventDialog {...props} countsAsYours photoCount={0} />);
  expect(screen.getByText(words)).toBeOnTheScreen();
});

test("in a sheet, a refusal and the buttons stay in view while the choices scroll", async () => {
  const { body, footer } = await renderInSheet(<LeaveEventDialog {...props} error="You didn’t leave. Try again." />);

  expect(footer.getByRole("alert")).toHaveTextContent("You didn’t leave. Try again.");
  expect(footer.getByRole("button", { name: "Stay" })).toBeOnTheScreen();
  expect(body.getAllByRole("radio")).toHaveLength(2);
});

test("with the largest text a usual word of the event's name stays whole", async () => {
  await renderWithI18n(<LeaveEventDialog {...props} photoCount={0} />);

  expect(screen.getByRole("header", { name: "Leave Sam & Jo’s wedding?" })).toHaveProp(
    "maxFontSizeMultiplier",
    MaxTextScale.bigName,
  );
});
