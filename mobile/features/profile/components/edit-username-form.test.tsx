import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import { ChangeUsernameButton } from "./change-username-button";
import { EditUsernameForm } from "./edit-username-form";
import type { UsernameAvailabilityState, UsernameView } from "../lib/username";

// The pencil tick draws on instantly, so its animation doesn't outlive a test.
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const BODY = "Your unique handle on Everglow. You can change it twice every 14 days.";

const available: UsernameAvailabilityState = {
  status: "available",
  username: "ada.l",
  reason: null,
  message: "Username is available",
  canSubmit: true,
  suggestions: [],
};

const renderButton = (props: Partial<Parameters<typeof ChangeUsernameButton>[0]> = {}) => {
  const onSubmit = jest.fn();
  const all = { username: "ada.l", isChanged: true, isSubmitting: false, availability: available, onSubmit, ...props };
  return renderWithI18n(<ChangeUsernameButton {...all} />).then(() => onSubmit);
};

test("a free handle changes from the button", async () => {
  const onSubmit = await renderButton();
  await userEvent.setup().press(screen.getByRole("button", { name: "Change to @ada.l" }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

test("the current handle can't be changed to itself", async () => {
  await renderButton({ username: "ada", isChanged: false, availability: { ...available, username: "ada" } });
  expect(screen.getByRole("button", { name: "Change to @ada" })).toBeDisabled();
});

test("a taken handle can't be used", async () => {
  await renderButton({ availability: { ...available, status: "unavailable", reason: "TAKEN", canSubmit: false } });
  expect(screen.getByRole("button", { name: "Change to @ada.l" })).toBeDisabled();
});

test("the button waits while the change is saved", async () => {
  await renderButton({ isSubmitting: true });
  const button = screen.getByRole("button", { name: "Change to @ada.l" });
  expect(button).toBeDisabled();
  expect(button).toBeBusy();
});

describe("what the checks say", () => {
  const lines: [string, UsernameView, string | null][] = [
    ["nothing yet", { kind: "idle" }, null],
    ["still short", { kind: "hint", message: "At least 3 characters" }, "At least 3 characters"],
    ["checking", { kind: "checking" }, "Checking…"],
    ["free", { kind: "available" }, "Available"],
    ["taken", { kind: "taken", suggestions: [] }, "@ada.l isn’t available. Try another."],
    ["a wrong character", { kind: "notAllowed", message: "No spaces" }, "No spaces"],
  ];

  test.each(lines)("%s: one line, and the text under it keeps its place", async (_name, view, line) => {
    await renderWithI18n(<EditUsernameForm username="ada.l" view={view} />);

    const texts = screen.root!.queryAll((node) => node.type === "Text").map((node) => node.children.join(""));
    expect(texts).toEqual(line ? [line, BODY] : [BODY]);
    // The line has its own place above the text whether or not it says anything.
    expect(screen.root!.children).toHaveLength(2);
  });

  test("a check that failed can be tried again, in the same place", async () => {
    const onRetry = jest.fn();
    await renderWithI18n(<EditUsernameForm username="ada.l" view={{ kind: "checkFailed", onRetry }} />);
    expect(screen.getByText("Couldn’t check that one.")).toBeOnTheScreen();
    expect(screen.root!.children).toHaveLength(2);
    await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
