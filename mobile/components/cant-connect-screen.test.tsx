import { renderWithI18n } from "@/testing/render";
import { onlineManager } from "@tanstack/react-query";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { CantConnectScreen, type CantConnectReason } from "./cant-connect-screen";

const onRetry = jest.fn();
const onSignIn = jest.fn();
const renderScreen = (reason: CantConnectReason, isRetrying = false) =>
  renderWithI18n(<CantConnectScreen reason={reason} onRetry={onRetry} isRetrying={isRetrying} onSignIn={onSignIn} />);

beforeEach(() => {
  onRetry.mockReset();
  onSignIn.mockReset();
  onlineManager.setOnline(true);
});
afterAll(() => onlineManager.setOnline(true));

test.each([
  ["unreachable", "Can’t reach\nEverglow.", "Try again in a moment."],
  ["problem", "Everglow has\na problem.", "It isn’t your connection. Try again in a moment."],
] as const)("%s says what went wrong, and retries the last step", async (reason, title, body) => {
  await renderScreen(reason);
  expect(screen.getByRole("header", { name: title })).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent(body);
  expect(screen.queryByText("No connection")).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

test("offers another account only when Everglow has a problem and the phone is online", async () => {
  await renderScreen("problem");
  await fireEvent.press(screen.getByRole("button", { name: "Use another account" }));
  expect(onSignIn).toHaveBeenCalledTimes(1);
  await act(async () => onlineManager.setOnline(false));
  expect(screen.getAllByRole("button")).toHaveLength(1);
});

test("offers only Try again when nothing answers", async () => {
  await renderScreen("unreachable");
  expect(screen.getAllByRole("button")).toHaveLength(1);
});

test("says the phone is offline only while it is, whatever went wrong before", async () => {
  await renderScreen("problem");
  await act(async () => onlineManager.setOnline(false));
  expect(screen.getByRole("header", { name: "You’re\noffline." })).toBeOnTheScreen();
  expect(screen.getByText("No connection")).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Check your Wi-Fi or mobile data, then try again.");
  await act(async () => onlineManager.setOnline(true));
  expect(screen.getByRole("header", { name: "Everglow has\na problem." })).toBeOnTheScreen();
});

test("shows the retry as busy while it runs", async () => {
  await renderScreen("unreachable", true);
  expect(screen.getByRole("button", { name: "Try again" })).toBeBusy();
});

test("a login that can't be checked says so and offers to sign in again", async () => {
  await renderScreen("signIn");
  expect(screen.queryByText("No connection")).not.toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent(/can’t check your sign-in right now/);
  await fireEvent.press(screen.getByRole("button", { name: "Sign in again" }));
  expect(onSignIn).toHaveBeenCalledTimes(1);
});
