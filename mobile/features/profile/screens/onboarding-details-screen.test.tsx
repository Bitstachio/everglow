import { createApiError } from "@/lib/api/errors";
import { pressTwice } from "@/testing/press-twice";
import { renderWithI18n } from "@/testing/render";
import { fireEvent, screen, userEvent, waitFor } from "@testing-library/react-native";
import { KEYBOARD_HEIGHT, keyboardLift, openKeyboard } from "@/testing/keyboard";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { UsernameAvailabilityState } from "../lib/username";
import { OnboardingDraftProvider } from "../onboarding-draft";
import OnboardingDetailsScreen from "./onboarding-details-screen";

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
  router: {
    push: (href: unknown) => mockPush(href),
    replace: (href: unknown) => mockReplace(href),
  },
}));

// Pencil marks render already drawn, so no animation runs outside act().
const mockOpenBrowser = jest.fn();
jest.mock("expo-web-browser", () => ({ openBrowserAsync: (url: string) => mockOpenBrowser(url) }));
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const mockCompleteOnboarding = jest.fn();
const mockRefreshProfile = jest.fn();
let mockIdentity: { name?: string } | null = null;
let mockIsLoading = false;
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({
    identity: mockIdentity,
    completeOnboarding: mockCompleteOnboarding,
    refreshProfile: mockRefreshProfile,
    isLoading: mockIsLoading,
  }),
}));

const mockAlert = jest.fn();
jest.mock("react-native/Libraries/Alert/Alert", () => ({
  __esModule: true,
  default: { alert: (...args: unknown[]) => mockAlert(...args) },
}));

const mockAvailability = jest.fn();
jest.mock("../hooks/use-username-availability", () => ({
  useUsernameAvailability: (...args: unknown[]) => mockAvailability(...args),
}));

const state = (overrides: Partial<UsernameAvailabilityState>): UsernameAvailabilityState => ({
  status: "idle",
  username: "",
  reason: null,
  message: null,
  canSubmit: false,
  suggestions: [],
  ...overrides,
});

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
/** Leave the name out of `draft` to take it from the sign-in, and the username to have it made from the name. */
const renderStep = (username?: string, draft: { name?: string; acceptedTerms?: boolean } = { name: "Maya Chen" }) =>
  renderWithI18n(<OnboardingDetailsScreen />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <OnboardingDraftProvider initial={{ ...draft, username }}>{children}</OnboardingDraftProvider>
      </SafeAreaProvider>
    ),
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockIdentity = null;
  mockIsLoading = false;
  mockCompleteOnboarding.mockResolvedValue(undefined);
  mockAvailability.mockReturnValue(state({}));
});

test("asks for the name and the username on the first of two steps, with no way back", async () => {
  await renderStep("", {});
  expect(screen.getByText("Step 1 of 2")).toBeOnTheScreen();
  expect(screen.getByLabelText("Your name")).toHaveDisplayValue("");
  expect(screen.getByLabelText("Your name")).toHaveProp("autoFocus", true);
  expect(screen.getByLabelText("Username")).toHaveDisplayValue("");
  expect(screen.queryByRole("button", { name: "Back" })).not.toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
});

test("prefills the name from the sign-in, and the username from it, with the keyboard closed", async () => {
  mockIdentity = { name: "Ada Lovelace" };
  await renderStep(undefined, {});
  expect(screen.getByLabelText("Your name")).toHaveDisplayValue("Ada Lovelace");
  expect(screen.getByLabelText("Your name")).toHaveProp("autoFocus", false);
  expect(screen.getByLabelText("Username")).toHaveDisplayValue("adalovelace");
  expect(mockAvailability).toHaveBeenLastCalledWith("adalovelace", { name: "Ada Lovelace" });
});

test("the username follows the name until the person edits it, also after emptying it", async () => {
  await renderStep(undefined, {});
  const name = screen.getByLabelText("Your name");
  const username = screen.getByLabelText("Username");
  await fireEvent.changeText(name, "Maya");
  expect(username).toHaveDisplayValue("maya");
  await fireEvent.changeText(name, "Maya Chen");
  expect(username).toHaveDisplayValue("mayachen");

  await fireEvent.changeText(username, "maya.c");
  await fireEvent.changeText(name, "Maya Chen-Ross");
  expect(username).toHaveDisplayValue("maya.c");

  await fireEvent.changeText(username, "");
  await fireEvent.changeText(name, "Maya Ross");
  expect(username).toHaveDisplayValue("");
});

test("a picked free username stays when the name changes", async () => {
  const user = userEvent.setup();
  mockAvailability.mockReturnValue(
    state({ status: "unavailable", username: "mayachen", reason: "TAKEN", suggestions: ["maya.chen"] }),
  );
  await renderStep();
  await user.press(screen.getByRole("button", { name: "Use @maya.chen" }));
  await fireEvent.changeText(screen.getByLabelText("Your name"), "Maya Ross");
  expect(screen.getByLabelText("Username")).toHaveDisplayValue("maya.chen");
});

test("the terms show from the start, unticked, and an available username alone doesn't sign anyone up", async () => {
  await renderStep("", {});
  expect(screen.getByRole("checkbox")).not.toBeChecked();

  mockAvailability.mockReturnValue(state({ status: "available", username: "mayachen", canSubmit: true }));
  await fireEvent.changeText(screen.getByLabelText("Your name"), "Maya Chen");
  await fireEvent.changeText(screen.getByLabelText("Username"), "mayachen");
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
  expect(mockCompleteOnboarding).not.toHaveBeenCalled();
});

test("does not take an email address as the name", async () => {
  mockIdentity = { name: "ada@example.com" };
  await renderStep("", {});
  expect(screen.getByLabelText("Your name")).toHaveDisplayValue("");
});

test("a typed name is what the free usernames are built from", async () => {
  const user = userEvent.setup();
  await renderStep("", {});
  await user.type(screen.getByLabelText("Your name"), "Ada");
  await user.type(screen.getByLabelText("Username"), "a");
  expect(mockAvailability).toHaveBeenLastCalledWith("a", { name: "Ada" });
});

test("lowercases as you type and checks availability with the name", async () => {
  const user = userEvent.setup();
  await renderStep("");

  await user.type(screen.getByLabelText("Username"), "Maya");

  expect(screen.getByLabelText("Username")).toHaveDisplayValue("maya");
  expect(mockAvailability).toHaveBeenLastCalledWith("maya", { name: "Maya Chen" });
});

test("labels the field Username and keeps the rule out of the way until it is broken", async () => {
  await renderStep();
  expect(screen.getByText("Username")).toBeOnTheScreen();
  expect(screen.queryByText(/Your handle/)).not.toBeOnTheScreen();
  expect(screen.queryByText(/a–z/)).not.toBeOnTheScreen();
});

test("says only how long a name must be while a short one is still being typed", async () => {
  await renderStep("ma");
  expect(screen.queryByText(/a–z/)).not.toBeOnTheScreen();
  expect(screen.getByText("At least 3 characters")).toBeOnTheScreen();
});

test("a short username is a mistake when the field is left, in the place kept for messages", async () => {
  await renderStep();
  const field = screen.getByLabelText("Username");
  const tooShort = () => screen.getByText("At least 3 characters");
  await fireEvent.changeText(field, "ma");
  expect(tooShort()).not.toHaveProp("className", expect.stringContaining("text-pencil"));

  await fireEvent(field, "blur");
  expect(tooShort()).toHaveProp("className", expect.stringContaining("text-pencil"));
  expect(tooShort().parent).toHaveStyle({ minHeight: 34 });

  await fireEvent.changeText(field, "m");
  expect(tooShort()).not.toHaveProp("className", expect.stringContaining("text-pencil"));
});

test("shows the rule when the server says the format is wrong", async () => {
  mockAvailability.mockReturnValue(state({ status: "unavailable", username: "maya", reason: "INVALID_FORMAT" }));
  await renderStep("maya");
  expect(screen.getByText("Use a–z, 0–9, dots and underscores, 3 to 30")).toBeOnTheScreen();
});

test("writes out the rule before asking the server", async () => {
  await renderStep("maya chen!");
  expect(screen.getByText("No spaces or “!”")).toBeOnTheScreen();
  expect(screen.getByText("Use a–z, 0–9, dots and underscores, 3 to 30")).toBeOnTheScreen();
});

test("says Checking… while the check runs, without the rule", async () => {
  mockAvailability.mockReturnValue(state({ status: "checking", username: "maya" }));
  await renderStep("maya");
  expect(screen.getByText("Checking…")).toBeOnTheScreen();
  expect(screen.queryByText(/a–z/)).not.toBeOnTheScreen();
});

test("offers free names when it's taken, and tapping one fills it in", async () => {
  const user = userEvent.setup();
  mockAvailability.mockReturnValue(
    state({ status: "unavailable", username: "maya", reason: "TAKEN", suggestions: ["maya.chen", "mayachen"] }),
  );
  await renderStep("maya");

  expect(screen.getByText("Not available")).toBeOnTheScreen();
  expect(screen.getByText("@maya isn’t available. These are free:")).toBeOnTheScreen();
  // Nothing is chosen yet, so nothing looks chosen.
  const suggestions = screen.getByRole("button", { name: "Use @maya.chen" }).parent!;
  expect(suggestions.children).toHaveLength(2);
  expect(JSON.stringify(suggestions.toJSON())).not.toContain("RNSVG");
  await user.press(screen.getByRole("button", { name: "Use @maya.chen" }));
  expect(screen.getByLabelText("Username")).toHaveDisplayValue("maya.chen");
});

test("a check that failed can be tried again, and Continue stays off", async () => {
  const user = userEvent.setup();
  const retry = jest.fn();
  mockAvailability.mockReturnValue(state({ status: "unavailable", username: "maya", retry }));
  await renderStep("maya", { name: "Maya Chen", acceptedTerms: true });
  expect(screen.getByText("Couldn’t check that one.")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  await user.press(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledTimes(1);
});

test("Continue waits for an available name and the terms, completes onboarding, then asks for a photo", async () => {
  const user = userEvent.setup();
  mockAvailability.mockReturnValue(state({ status: "available", username: "maya.chen", canSubmit: true }));
  await renderStep("maya.chen");

  expect(screen.getByText("Available")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  await user.press(screen.getByRole("checkbox", { name: "I agree to the terms and the privacy policy" }));
  await user.press(screen.getByRole("button", { name: "Continue" }));

  await waitFor(() =>
    expect(mockCompleteOnboarding).toHaveBeenCalledWith({
      name: "Maya Chen",
      username: "maya.chen",
      acceptedTerms: true,
    }),
  );
  expect(mockReplace).toHaveBeenCalledWith("/onboarding/photo");
});

test("two quick taps on Continue send one sign-up", async () => {
  mockAvailability.mockReturnValue(state({ status: "available", username: "maya.c", canSubmit: true }));
  mockCompleteOnboarding.mockReturnValue(new Promise(() => {}));
  await renderStep("maya.c", { name: "Maya Chen", acceptedTerms: true });
  await pressTwice(screen.getByRole("button", { name: "Continue" }));
  expect(mockCompleteOnboarding).toHaveBeenCalledTimes(1);
});

test("Continue also waits for a name of two characters", async () => {
  const user = userEvent.setup();
  mockAvailability.mockReturnValue(state({ status: "available", username: "maya.chen", canSubmit: true }));
  await renderStep("maya.chen", { name: " M " });

  await user.press(screen.getByRole("checkbox", { name: "I agree to the terms and the privacy policy" }));
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();

  await user.type(screen.getByLabelText("Your name"), "aya");
  expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
});

test("opens the terms and the privacy policy from the sentence", async () => {
  const user = userEvent.setup();
  mockAvailability.mockReturnValue(state({ status: "available", username: "maya.chen", canSubmit: true }));
  await renderStep("maya.chen");

  await user.press(screen.getByRole("link", { name: "terms" }));
  await user.press(screen.getByRole("link", { name: "privacy policy" }));
  expect(mockOpenBrowser).toHaveBeenNthCalledWith(1, "https://everglow.social/en/terms");
  expect(mockOpenBrowser).toHaveBeenNthCalledWith(2, "https://everglow.social/en/privacy");
  expect(mockPush).not.toHaveBeenCalled();
});

test("a name taken just before Continue says so", async () => {
  const user = userEvent.setup();
  mockAvailability.mockReturnValue(state({ status: "available", username: "maya.chen", canSubmit: true }));
  mockCompleteOnboarding.mockRejectedValue(createApiError("taken", { status: 409, code: "USERNAME_TAKEN" }));
  await renderStep("maya.chen");

  await user.press(screen.getByRole("checkbox", { name: "I agree to the terms and the privacy policy" }));
  await user.press(screen.getByRole("button", { name: "Continue" }));

  expect(await screen.findByText("@maya.chen isn’t available. Try another.")).toBeOnTheScreen();
  expect(mockAlert).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
});

test("an onboarding that already went through goes on to the photo", async () => {
  const user = userEvent.setup();
  mockAvailability.mockReturnValue(state({ status: "available", username: "maya.chen", canSubmit: true }));
  mockCompleteOnboarding.mockRejectedValue(createApiError("exists", { status: 409, code: "DETAILS_ALREADY_EXIST" }));
  mockRefreshProfile.mockResolvedValue({ id: "user-1", isOnboarded: true });
  await renderStep("maya.chen");

  await user.press(screen.getByRole("checkbox", { name: "I agree to the terms and the privacy policy" }));
  await user.press(screen.getByRole("button", { name: "Continue" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/onboarding/photo"));
  expect(mockRefreshProfile).toHaveBeenCalled();
  expect(mockAlert).not.toHaveBeenCalled();
});

test.each([
  ["the API fails", () => mockRefreshProfile.mockResolvedValueOnce(null)],
  ["there is no connection", () => mockRefreshProfile.mockRejectedValueOnce(new Error("offline"))],
])("a finished profile that can't be reloaded because %s says so, and Continue tries again", async (_why, fail) => {
  const user = userEvent.setup();
  mockAvailability.mockReturnValue(state({ status: "available", username: "maya.chen", canSubmit: true }));
  mockCompleteOnboarding.mockRejectedValue(createApiError("exists", { status: 409, code: "DETAILS_ALREADY_EXIST" }));
  fail();
  await renderStep("maya.chen");

  await user.press(screen.getByRole("checkbox", { name: "I agree to the terms and the privacy policy" }));
  await user.press(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(mockAlert).toHaveBeenCalledTimes(1));
  expect(mockReplace).not.toHaveBeenCalled();

  mockRefreshProfile.mockResolvedValue({ id: "user-1", isOnboarded: true });
  await user.press(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/onboarding/photo"));
});

test("any other failure is said in an alert", async () => {
  const user = userEvent.setup();
  mockAvailability.mockReturnValue(state({ status: "available", username: "maya.chen", canSubmit: true }));
  mockCompleteOnboarding.mockRejectedValue(new Error("boom"));
  await renderStep("maya.chen");

  await user.press(screen.getByRole("checkbox", { name: "I agree to the terms and the privacy policy" }));
  await user.press(screen.getByRole("button", { name: "Continue" }));

  await waitFor(() => expect(mockAlert).toHaveBeenCalledWith("Couldn’t save your profile", expect.any(String)));
});

test("Continue stays above the keyboard", async () => {
  await renderStep("maya.c");
  await openKeyboard(screen.getByRole("button", { name: "Continue" }));
  expect(keyboardLift(screen.getByRole("button", { name: "Continue" }))).toBe(KEYBOARD_HEIGHT);
});

test("while Continue is saving, typing in either field is ignored and the terms stay locked", async () => {
  const user = userEvent.setup();
  mockIsLoading = true;
  mockAvailability.mockReturnValue(state({ status: "available", username: "maya.chen", canSubmit: true }));
  await renderStep("maya.chen", { name: "Maya Chen", acceptedTerms: true });

  const name = screen.getByLabelText("Your name");
  const username = screen.getByLabelText("Username");
  const terms = screen.getByRole("checkbox", { name: "I agree to the terms and the privacy policy" });

  await user.type(name, "!");
  await user.type(username, "!");
  expect(name).toHaveDisplayValue("Maya Chen");
  expect(username).toHaveDisplayValue("maya.chen");
  expect(name.props.editable).not.toBe(false);
  expect(username.props.editable).not.toBe(false);

  expect(terms).toBeDisabled();
  expect(terms).toBeChecked();
  expect(terms).toHaveProp("className", expect.stringContaining("opacity-50"));
  await fireEvent.press(terms);
  expect(terms).toBeChecked();

  await fireEvent(username, "submitEditing");
  expect(mockCompleteOnboarding).not.toHaveBeenCalled();
});

test("the username field uses the done key and submits once the form is ready", async () => {
  const user = userEvent.setup();
  mockAvailability.mockReturnValue(state({ status: "available", username: "maya.chen", canSubmit: true }));
  await renderStep("maya.chen");

  const username = screen.getByLabelText("Username");
  expect(username).toHaveProp("returnKeyType", "done");

  await fireEvent(username, "submitEditing");
  expect(mockCompleteOnboarding).not.toHaveBeenCalled();

  await user.press(screen.getByRole("checkbox", { name: "I agree to the terms and the privacy policy" }));
  await fireEvent(username, "submitEditing");

  await waitFor(() =>
    expect(mockCompleteOnboarding).toHaveBeenCalledWith({
      name: "Maya Chen",
      username: "maya.chen",
      acceptedTerms: true,
    }),
  );
  expect(mockReplace).toHaveBeenCalledWith("/onboarding/photo");
});
