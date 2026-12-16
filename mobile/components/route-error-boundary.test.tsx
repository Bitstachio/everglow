import { fireEvent, render, screen } from "@testing-library/react-native";
import { RootErrorBoundary, ScreenErrorBoundary } from "./route-error-boundary";

const mockRouter = { back: jest.fn(), canGoBack: jest.fn(() => true) };

jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
}));

const crash = new Error("secret boom");
const retry = jest.fn(() => Promise.resolve());

beforeEach(() => {
  jest.clearAllMocks();
  mockRouter.canGoBack.mockReturnValue(true);
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

test("a crashed screen offers Try again and Back, and hides the thrown message", async () => {
  await render(<ScreenErrorBoundary error={crash} retry={retry} />);

  expect(screen.getByText("Stopped")).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: "This screen stopped" })).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  expect(screen.queryByText("secret boom")).not.toBeOnTheScreen();
  expect(console.error).toHaveBeenCalledWith(crash);

  await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole("button", { name: "Back" }));
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});

test("a crashed screen with nowhere to go has no Back", async () => {
  mockRouter.canGoBack.mockReturnValue(false);
  await render(<ScreenErrorBoundary error={crash} retry={retry} />);
  expect(screen.queryByRole("button", { name: "Back" })).not.toBeOnTheScreen();
});

test("a crashed root layout offers Try again and no Back", async () => {
  await render(<RootErrorBoundary error={crash} retry={retry} />);

  expect(screen.getByRole("header", { name: "Everglow stopped" })).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  expect(screen.queryByText("secret boom")).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Back" })).not.toBeOnTheScreen();
  expect(console.error).toHaveBeenCalledWith(crash);

  await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledTimes(1);
  expect(mockRouter.back).not.toHaveBeenCalled();
});
