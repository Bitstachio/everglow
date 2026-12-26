import { renderWithI18n } from "@/testing/render";
import { fireEvent, screen } from "@testing-library/react-native";
import { CantConnectScreen } from "./cant-connect-screen";

test("says the lab is out of reach and retries the last step", async () => {
  const onRetry = jest.fn();
  await renderWithI18n(<CantConnectScreen onRetry={onRetry} isRetrying={false} />);
  expect(screen.getByRole("header", { name: "The lab is out\nof reach." })).toBeOnTheScreen();
  expect(screen.getByText("No connection")).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent(/Check your Wi-Fi or mobile data/);
  fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

test("shows the retry as busy while it runs", async () => {
  await renderWithI18n(<CantConnectScreen onRetry={jest.fn()} isRetrying />);
  expect(screen.getByRole("button", { name: "Try again" })).toBeBusy();
});

test("only a login that can't be checked says so and offers to sign in again", async () => {
  const onSignIn = jest.fn();
  const { rerender } = await renderWithI18n(<CantConnectScreen onRetry={jest.fn()} isRetrying={false} />);
  expect(screen.queryByRole("button", { name: "Sign in again" })).not.toBeOnTheScreen();

  await rerender(<CantConnectScreen onRetry={jest.fn()} isRetrying={false} onSignIn={onSignIn} />);
  expect(screen.queryByText("No connection")).not.toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent(/can’t check your sign-in right now/);
  fireEvent.press(screen.getByRole("button", { name: "Sign in again" }));
  expect(onSignIn).toHaveBeenCalledTimes(1);
});
