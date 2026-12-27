import { closeKeyboard, KEYBOARD_HEIGHT, keyboardLift, openKeyboard } from "@/testing/keyboard";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Platform, ScrollView, Text, TextInput } from "react-native";
import { FormColumn } from "./form-column";

const scrollTo = jest.spyOn(ScrollView.prototype, "scrollTo").mockImplementation(() => {});

// The mocked ScrollView has no content to measure in.
jest.mocked(ScrollView.prototype as unknown as { getInnerViewRef: jest.Mock }).getInnerViewRef.mockReturnValue({});

/** A focused field whose place in the column the phone reports as given. */
const focusField = ({ y, height }: { y: number; height: number }) =>
  jest.spyOn(TextInput.State, "currentlyFocusedInput").mockReturnValue({
    measureLayout: (_content: unknown, report: (...box: number[]) => void) => report(0, y, 350, height),
  } as unknown as ReturnType<typeof TextInput.State.currentlyFocusedInput>);

const viewport = (height: number) =>
  fireEvent(screen.getByTestId("fields"), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height } },
  });
const renderColumn = (footer: boolean) =>
  render(
    <FormColumn footer={footer ? <Text>Save</Text> : undefined}>
      <Text testID="fields">Fields</Text>
    </FormColumn>,
  );

afterEach(() => jest.clearAllMocks());

test.each(["ios", "android"] as const)(
  "the main button rises above the keyboard on %s, and comes back down",
  async (os) => {
    const platform = jest.replaceProperty(Platform, "OS", os);
    await renderColumn(true);
    const button = screen.getByText("Save");

    await openKeyboard(button);
    expect(keyboardLift(button)).toBe(KEYBOARD_HEIGHT);

    await closeKeyboard();
    expect(keyboardLift(button)).toBe(0);
    platform.restore();
  },
);

test("without a button, a keyboard opened by a sheet over the screen moves nothing", async () => {
  await renderColumn(false);
  const fields = screen.getByTestId("fields");
  await openKeyboard(fields);
  expect(keyboardLift(fields)).toBe(0);
});

test("a field the keyboard would cover is scrolled into view", async () => {
  await renderColumn(true);
  await viewport(600);
  focusField({ y: 400, height: 40 });

  await viewport(300);

  expect(scrollTo).toHaveBeenCalledWith({ y: 400 + 40 + 16 - 300 });
});

test("a field that already shows stays where it is", async () => {
  await renderColumn(true);
  focusField({ y: 40, height: 40 });
  await viewport(300);
  expect(scrollTo).not.toHaveBeenCalled();
});
