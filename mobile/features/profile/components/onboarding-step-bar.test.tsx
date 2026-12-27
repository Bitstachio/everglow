import { fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { OnboardingStepBar } from "./onboarding-step-bar";

test("renders the step label, back button, and trailing action", async () => {
  const onBack = jest.fn();
  await render(<OnboardingStepBar label="Step 2 of 2" backLabel="Back" onBack={onBack} action={<Text>Skip</Text>} />);
  expect(screen.getByText("Step 2 of 2")).toBeOnTheScreen();
  expect(screen.getByText("Skip")).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Back" }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test("omits the back button when onBack is not provided", async () => {
  await render(<OnboardingStepBar label="Step 1 of 2" backLabel="Back" />);
  expect(screen.getByText("Step 1 of 2")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
});

test("grows vertically and keeps horizontal breathing room at larger text sizes", async () => {
  await render(<OnboardingStepBar label="Step 1 of 2" backLabel="Back" />);
  const bar = screen.root;
  expect(bar).toHaveProp("className", expect.stringMatching(/(^| )min-h-14( |$)/));
  expect(bar).toHaveProp("className", expect.stringMatching(/(^| )gap-2( |$)/));
  expect(bar).toHaveProp("className", expect.stringMatching(/(^| )py-1\.5( |$)/));
  expect(bar).not.toHaveProp("className", expect.stringMatching(/(^| )h-/));
});
