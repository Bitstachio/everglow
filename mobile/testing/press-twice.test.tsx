import { useState } from "react";
import { Pressable, Text } from "react-native";
import { render, screen } from "@testing-library/react-native";
import { pressTwice } from "./press-twice";

test("fires two taps before React re-renders without overlapping act() warnings", async () => {
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  const onPress = jest.fn();

  const Button = () => {
    const [busy, setBusy] = useState(false);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Submit"
        disabled={busy}
        onPress={() => {
          onPress();
          setBusy(true);
        }}
      >
        <Text>Submit</Text>
      </Pressable>
    );
  };

  try {
    await render(<Button />);
    await pressTwice(screen.getByRole("button", { name: "Submit" }));
    expect(onPress).toHaveBeenCalledTimes(2);
    expect(error).not.toHaveBeenCalled();
  } finally {
    error.mockRestore();
  }
});

test("does nothing when the button is already disabled", async () => {
  const onPress = jest.fn();
  await render(
    <Pressable accessibilityRole="button" accessibilityLabel="Submit" disabled onPress={onPress}>
      <Text>Submit</Text>
    </Pressable>,
  );

  await pressTwice(screen.getByRole("button", { name: "Submit" }));
  expect(onPress).not.toHaveBeenCalled();
});
