import { fireEvent, render, screen } from "@testing-library/react-native";
import { setSignInAgainHandler } from "@/lib/sign-in-again";
import { ScreenState } from "./screen-state";

test("loading is a spinner with a spoken label, Loading by default, printed under it", async () => {
  await render(<ScreenState state="loading" />);
  expect(screen.getByLabelText("Loading")).toBeOnTheScreen();
  expect(screen.getByText("Loading", { includeHiddenElements: true })).toBeOnTheScreen();

  await render(<ScreenState state="loading" label="Loading settings" inline />);
  expect(screen.getByLabelText("Loading settings")).toBeOnTheScreen();
});

test("a failed load says what failed and retries in place", async () => {
  const onRetry = jest.fn();
  const onBack = jest.fn();
  await render(
    <ScreenState
      state="error"
      title="Couldn’t load this event"
      message="Something went wrong. Try again."
      onRetry={onRetry}
      onBack={onBack}
    />,
  );
  expect(screen.getByText("Didn’t load")).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: "Couldn’t load this event" })).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(onRetry).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole("button", { name: "Back" }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test("offline, it says so instead of what failed", async () => {
  await render(
    <ScreenState
      state="error"
      offline
      title="Couldn’t load this event"
      message="Network error. Please check your connection."
      onRetry={jest.fn()}
      onBack={jest.fn()}
    />,
  );
  expect(screen.getByText("No connection")).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: "You’re offline" })).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Check your Wi-Fi or mobile data, then try again.");
  expect(screen.queryByText("Couldn’t load this event")).not.toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Back" })).toBeOnTheScreen();
});

test("a retry on its way shows Try again as busy", async () => {
  await render(<ScreenState state="error" message="Failed" retryLabel="Retry" onRetry={jest.fn()} retrying />);
  expect(screen.getByRole("button", { name: "Retry" })).toBeBusy();
});

test("a failed load can name its own edge", async () => {
  await render(<ScreenState state="error" edge="Stopped" message="Failed" onRetry={jest.fn()} />);
  expect(screen.getByText("Stopped")).toBeOnTheScreen();
  expect(screen.queryByText("Didn’t load")).not.toBeOnTheScreen();
});

test("without onBack there is no back button", async () => {
  await render(<ScreenState state="error" message="Failed" onRetry={jest.fn()} />);
  expect(screen.queryByRole("button", { name: "Back" })).not.toBeOnTheScreen();
});

test("an inline error shows only the message and Try again", async () => {
  await render(
    <ScreenState
      state="error"
      title="Ignored inline"
      message="Couldn’t load"
      onRetry={jest.fn()}
      onBack={jest.fn()}
      inline
    />,
  );
  expect(screen.queryByRole("header")).not.toBeOnTheScreen();
  expect(screen.getByText("Couldn’t load")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Try again" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Back" })).not.toBeOnTheScreen();
});

test("an inline error offline says there is no connection", async () => {
  await render(<ScreenState state="error" offline message="Couldn’t load" onRetry={jest.fn()} inline />);
  expect(screen.getByText("No connection")).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Check your Wi-Fi or mobile data, then try again.");
});

test.each([true, false])("only a login that can't be checked offers to sign in again (inline: %s)", async (inline) => {
  const onSignInAgain = jest.fn();
  setSignInAgainHandler(onSignInAgain);
  const { rerender } = await render(<ScreenState inline={inline} state="error" message="x" onRetry={jest.fn()} />);
  expect(screen.queryByRole("button", { name: "Sign in again" })).not.toBeOnTheScreen();

  await rerender(<ScreenState inline={inline} state="error" message="x" signInCheck onRetry={jest.fn()} />);
  await fireEvent.press(screen.getByRole("button", { name: "Sign in again" }));
  expect(onSignInAgain).toHaveBeenCalledTimes(1);
  setSignInAgainHandler(null);
});
