import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import { DeleteEventDialog } from "./delete-event-dialog";

const props = {
  edge: "Closed 24 May · 4 people",
  body: "The name, dates and people go too, for all 4 people. The photos were already removed when it closed.",
  confirmLabel: "Delete Sam & Jo’s wedding",
  error: null,
  isDeleting: false,
  onConfirm: jest.fn(),
  onKeep: jest.fn(),
};

beforeEach(() => jest.clearAllMocks());

test("enables both actions while idle and calls their handlers when pressed", async () => {
  await renderWithI18n(<DeleteEventDialog {...props} />);

  expect(screen.getByText(props.edge)).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: "Delete the event?" })).toBeOnTheScreen();
  expect(screen.getByText(props.body)).toBeOnTheScreen();

  const confirm = screen.getByRole("button", { name: props.confirmLabel });
  const keep = screen.getByRole("button", { name: "Keep it" });
  expect(confirm).toBeEnabled();
  expect(keep).toBeEnabled();

  const user = userEvent.setup();
  await user.press(keep);
  expect(props.onKeep).toHaveBeenCalledTimes(1);
  await user.press(confirm);
  expect(props.onConfirm).toHaveBeenCalledTimes(1);
});

test("disables Keep it while deleting and re-enables it once idle", async () => {
  const view = await renderWithI18n(<DeleteEventDialog {...props} isDeleting />);

  const confirm = screen.getByRole("button", { name: props.confirmLabel });
  const keep = screen.getByRole("button", { name: "Keep it" });
  expect(confirm).toBeDisabled();
  expect(keep).toBeDisabled();

  const user = userEvent.setup();
  await user.press(keep);
  expect(props.onKeep).not.toHaveBeenCalled();

  await view.rerender(<DeleteEventDialog {...props} isDeleting={false} />);
  expect(screen.getByRole("button", { name: "Keep it" })).toBeEnabled();
});

test("shows an error message as an alert when deletion fails", async () => {
  await renderWithI18n(<DeleteEventDialog {...props} error="Couldn’t delete the event. Try again." />);

  expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t delete the event. Try again.");
});
