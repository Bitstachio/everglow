import { fireEvent, render, screen, userEvent } from "@testing-library/react-native";
import { TermsCheck } from "./terms-check";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

test("toggles when enabled", async () => {
  const onToggle = jest.fn();
  await render(
    <TermsCheck checked={false} onToggle={onToggle} accessibilityLabel="Agree to terms">
      Agree to terms
    </TermsCheck>,
  );

  const checkbox = screen.getByRole("checkbox", { name: "Agree to terms" });
  expect(checkbox).toBeEnabled();
  expect(checkbox).not.toBeChecked();
  expect(checkbox).not.toHaveProp("className", expect.stringContaining("opacity-50"));

  await userEvent.setup().press(checkbox);
  expect(onToggle).toHaveBeenCalledTimes(1);
});

test("dims and ignores presses when disabled", async () => {
  const onToggle = jest.fn();
  await render(
    <TermsCheck checked disabled onToggle={onToggle} accessibilityLabel="Agree to terms">
      Agree to terms
    </TermsCheck>,
  );

  const checkbox = screen.getByRole("checkbox", { name: "Agree to terms" });
  expect(checkbox).toBeDisabled();
  expect(checkbox).toBeChecked();
  expect(checkbox).toHaveProp("className", expect.stringContaining("opacity-50"));

  await fireEvent.press(checkbox);
  expect(onToggle).not.toHaveBeenCalled();
});
