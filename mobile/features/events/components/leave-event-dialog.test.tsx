import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { MaxTextScale } from "@/constants/text-scale";
import { renderWithI18n } from "@/testing/render";
import { screen, userEvent, within } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { LeaveEventDialog } from "./leave-event-dialog";

const props = {
  rollTitle: "Sam & Jo’s wedding",
  frameCount: 12,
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
  expect(screen.getByText("All 12 are removed for everyone. This can’t be undone.")).toBeOnTheScreen();
  expect(screen.getByText("You can join again with an invite link.")).toBeOnTheScreen();

  const user = userEvent.setup();
  await user.press(screen.getByRole("radio", { name: /Delete them/ }));
  expect(props.onChoose).toHaveBeenCalledWith("DELETE");
  await user.press(screen.getByRole("button", { name: "Stay" }));
  expect(props.onStay).toHaveBeenCalledTimes(1);
  expect(props.onConfirm).not.toHaveBeenCalled();
});

test("says which frames go in words that fit the count", async () => {
  const view = await renderWithI18n(<LeaveEventDialog {...props} frameCount={1} />);
  expect(screen.getByRole("header", { name: "What about your photo?" })).toBeOnTheScreen();
  expect(
    screen.getByRole("radio", { name: "Leave it in the event. Everyone keeps it until the event closes" }),
  ).toBeOnTheScreen();
  expect(screen.getByRole("radio", { name: /^Delete it/ })).toBeOnTheScreen();
  expect(screen.getByText("It’s removed for everyone. This can’t be undone.")).toBeOnTheScreen();

  await view.rerender(<LeaveEventDialog {...props} frameCount={2} />);
  expect(screen.getByRole("header", { name: "What about your 2 photos?" })).toBeOnTheScreen();
  expect(screen.getByText("Both are removed for everyone. This can’t be undone.")).toBeOnTheScreen();
});

test("a roll with no frames of yours, or a closed roll, does not ask", async () => {
  const view = await renderWithI18n(<LeaveEventDialog {...props} frameCount={0} />);
  expect(screen.getByRole("header", { name: "Leave Sam & Jo’s wedding?" })).toBeOnTheScreen();
  expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
  expect(screen.getByText("You can join again with an invite link.")).toBeOnTheScreen();

  await view.rerender(<LeaveEventDialog {...props} invite="closed" frameCount={12} />);
  expect(screen.getByText("It has closed, so you can’t join it again.")).toBeOnTheScreen();
  expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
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

  await view.rerender(<LeaveEventDialog {...props} invite={invite} frameCount={0} />);
  expect(screen.getByText(words)).toBeOnTheScreen();
  expect(screen.queryByText(/You can join again|photo/)).toBeNull();
});

test("an event you created says it still counts as yours, with or without photos", async () => {
  const words = "You can join again with an invite link. It still counts as one of your events until it closes.";
  const view = await renderWithI18n(<LeaveEventDialog {...props} countsAsYours />);
  expect(screen.getByText(words)).toBeOnTheScreen();

  await view.rerender(<LeaveEventDialog {...props} countsAsYours frameCount={0} />);
  expect(screen.getByText(words)).toBeOnTheScreen();
});

test("in a sheet, a refusal and the buttons stay in view while the choices scroll", async () => {
  const metrics = {
    frame: { x: 0, y: 0, width: 360, height: 640 },
    insets: { top: 0, left: 0, right: 0, bottom: 0 },
  };
  await renderWithI18n(
    <SafeAreaProvider initialMetrics={metrics}>
      <BottomSheet visible onClose={jest.fn()} kind="confirm" accessibilityLabel="Leave the event">
        <LeaveEventDialog {...props} error="You didn’t leave. Try again." />
      </BottomSheet>
    </SafeAreaProvider>,
  );

  const footer = within(screen.getByTestId("sheet-footer"));
  expect(footer.getByRole("alert")).toHaveTextContent("You didn’t leave. Try again.");
  expect(footer.getByRole("button", { name: "Stay" })).toBeOnTheScreen();
  expect(within(screen.getByTestId("sheet-body")).getAllByRole("radio")).toHaveLength(2);
});

test("with the largest text a usual word of the event's name stays whole", async () => {
  await renderWithI18n(<LeaveEventDialog {...props} frameCount={0} />);

  expect(screen.getByRole("header", { name: "Leave Sam & Jo’s wedding?" })).toHaveProp(
    "maxFontSizeMultiplier",
    MaxTextScale.bigName,
  );
});
