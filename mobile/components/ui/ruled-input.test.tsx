import { render, screen, userEvent } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Dimensions, Text } from "react-native";
import { RuledInput } from "./ruled-input";

test("types on the line", async () => {
  const onChangeText = jest.fn();
  await render(<RuledInput size="line" accessibilityLabel="Name" value="" onChangeText={onChangeText} />);
  await userEvent.setup().type(screen.getByLabelText("Name"), "A");
  expect(onChangeText).toHaveBeenCalledWith("A");
});

test("while it saves, typing is ignored but the keyboard stays: the field is still editable", async () => {
  const onChangeText = jest.fn();
  await render(<RuledInput size="line" accessibilityLabel="Name" value="Ada" onChangeText={onChangeText} saving />);
  const field = screen.getByLabelText("Name");
  await userEvent.setup().type(field, "!");
  expect(onChangeText).not.toHaveBeenCalled();
  expect(field.props.editable).not.toBe(false);
});

test("the place for a status is kept before there is one, so the field never changes width", async () => {
  const statusPlace = () => screen.root!.children[1];
  const minWidth = 71 * Dimensions.get("window").fontScale;
  const field = (status?: ReactNode) => (
    <RuledInput size="line" accessibilityLabel="Name" value="ada" status={status} />
  );
  const view = await render(field(null));
  expect(statusPlace()).toHaveStyle({ minWidth });
  await view.rerender(field(<Text>Checking…</Text>));
  expect(statusPlace()).toHaveStyle({ minWidth });
  expect(screen.getByText("Checking…")).toBeOnTheScreen();

  await view.rerender(field());
  expect(screen.root!.children).toHaveLength(1);
});

test.each([
  [0.85, 24],
  [1, 24],
  [2, 48],
])("at %sx system text the field is %s high, so the letters fit", async (fontScale, height) => {
  const usual = Dimensions.get("window");
  Dimensions.set({ window: { ...usual, fontScale } });
  try {
    await render(<RuledInput size="line" accessibilityLabel="Name" value="Ada" />);
    expect(screen.getByLabelText("Name")).toHaveStyle({ height });
  } finally {
    Dimensions.set({ window: usual });
  }
});
