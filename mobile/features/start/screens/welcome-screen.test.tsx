import { pressTwice } from "@/testing/press-twice";
import { renderWithI18n } from "@/testing/render";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import WelcomeScreen from "./welcome-screen";

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const SafeArea = ({ children }: { children: ReactNode }) => (
  <SafeAreaProvider initialMetrics={initialMetrics}>{children}</SafeAreaProvider>
);
const renderWelcome = () => renderWithI18n(<WelcomeScreen />, { wrapper: SafeArea });

const mockLogin = jest.fn();
const mockSignup = jest.fn();
const mockAlert = jest.fn();
let mockIsLoading = false;

jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ login: mockLogin, signup: mockSignup, isLoading: mockIsLoading }),
}));

let mockParams: { signedOut?: string; deleting?: string } = {};
jest.mock("expo-router", () => ({ useLocalSearchParams: () => mockParams }));

jest.mock("react-native/Libraries/Alert/Alert", () => ({
  __esModule: true,
  default: { alert: (...args: unknown[]) => mockAlert(...args) },
}));

beforeEach(() => {
  mockParams = {};
  mockIsLoading = false;
  mockLogin.mockReset().mockResolvedValue(undefined);
  mockSignup.mockReset().mockResolvedValue(undefined);
});

test("the header is the shared bar", async () => {
  await renderWelcome();
  expect(screen.getByTestId("top-bar-start")).toHaveTextContent("Everglow");
});

test("pitches the app and creates an account through sign-up", async () => {
  await renderWelcome();
  expect(screen.getByRole("header", { name: "Everyone’s photos.\nOne event for the night." })).toBeOnTheScreen();
  fireEvent.press(screen.getByRole("button", { name: "Create an account" }));
  await waitFor(() => expect(mockSignup).toHaveBeenCalledTimes(1));
  expect(mockLogin).not.toHaveBeenCalled();
});

test("Sign in opens the sign-in step", async () => {
  await renderWelcome();
  fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
});

test("Sign in sits under Create an account, not in the header", async () => {
  await renderWelcome();
  const actions = screen.getAllByRole("button");
  expect(actions.map((button) => button.props.accessibilityLabel)).toEqual(["Create an account", "Sign in"]);
});

test("while Auth0 is busy, neither action can be pressed", async () => {
  mockIsLoading = true;
  await renderWelcome();
  expect(screen.getByRole("button", { name: "Create an account" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
});

test("a failed sign-in says so", async () => {
  mockLogin.mockRejectedValue(new Error("Authentication failed. Please try again."));
  await renderWelcome();
  fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() =>
    expect(mockAlert).toHaveBeenCalledWith("Couldn’t sign in", "Authentication failed. Please try again."),
  );
});

test("after a 401 the welcome opens with the signed-out slip", async () => {
  mockParams = { signedOut: "1" };
  await renderWelcome();
  expect(screen.getByRole("header", { name: "Sign in again\nto see your events." })).toBeOnTheScreen();
  fireEvent.press(screen.getAllByRole("button", { name: "Sign in" }).at(-1)!);
  await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
});

test.each([
  ["1", /^For your safety, Everglow can sign you out after a while or after a password change\./],
  ["password", /^Changing your password signs you out\. Use the new one to sign in\./],
])("the signed-out slip gives the right reason (signedOut=%s)", async (signedOut, body) => {
  mockParams = { signedOut };
  await renderWelcome();
  expect(screen.getByText(body)).toBeOnTheScreen();
});

test("an account being deleted opens the welcome with a slip that says so, and no sign-in offer", async () => {
  mockParams = { deleting: "1" };
  await renderWelcome();
  expect(screen.getByRole("header", { name: "Your account\nis being deleted." })).toBeOnTheScreen();
  expect(screen.queryByText("Sign in again\nto see your events.")).not.toBeOnTheScreen();
  fireEvent.press(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByText("Your account\nis being deleted.")).not.toBeOnTheScreen());
});

test("a normal visit has no slip", async () => {
  await renderWelcome();
  expect(screen.queryByText("Sign in again\nto see your events.")).not.toBeOnTheScreen();
});

test("two quick taps open one sign-in", async () => {
  mockSignup.mockReturnValue(new Promise(() => {}));
  await renderWelcome();
  await pressTwice(screen.getByRole("button", { name: "Create an account" }));
  expect(mockSignup).toHaveBeenCalledTimes(1);
});

test("the spinner sits on the button that was tapped", async () => {
  mockLogin.mockReturnValue(new Promise(() => {}));
  await renderWelcome();
  fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
  mockIsLoading = true;
  await waitFor(() => expect(screen.getByRole("button", { name: "Sign in" })).toBeBusy());
  expect(screen.getByRole("button", { name: "Create an account" })).not.toBeBusy();
  expect(screen.getByRole("button", { name: "Create an account" })).toBeDisabled();
});
