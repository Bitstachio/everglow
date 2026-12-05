import { fireEvent, render, screen } from "@testing-library/react-native";
import { ScreenState } from "./screen-state";

test("loading is a spinner with a spoken label, Loading by default", async () => {
  await render(<ScreenState state="loading" />);
  expect(screen.getByLabelText("Loading")).toBeOnTheScreen();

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
      message="Network error. Please check your connection."
      retryLabel="Try again"
      onRetry={onRetry}
      onBack={onBack}
    />,
  );
  expect(screen.getByRole("header", { name: "Couldn’t load this event" })).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Network error. Please check your connection.");
  await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(onRetry).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole("button", { name: "Back" }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test("without onBack there is no back button", async () => {
  await render(<ScreenState state="error" message="Failed" retryLabel="Try again" onRetry={jest.fn()} />);
  expect(screen.queryByRole("button", { name: "Back" })).not.toBeOnTheScreen();
});

test("an inline error shows only the message and Try again", async () => {
  await render(
    <ScreenState
      state="error"
      title="Ignored inline"
      message="Couldn’t load"
      retryLabel="Try again"
      onRetry={jest.fn()}
      inline
    />,
  );
  expect(screen.queryByRole("header")).not.toBeOnTheScreen();
  expect(screen.getByText("Couldn’t load")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Try again" })).toBeOnTheScreen();
});
