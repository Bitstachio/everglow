import { render, screen, userEvent } from "@testing-library/react-native";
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
