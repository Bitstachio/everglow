import { renderWithI18n } from "@/testing/render";
import { renderInSheet } from "@/testing/render-in-sheet";
import { fireEvent, screen, userEvent } from "@testing-library/react-native";
import { AccessibilityInfo, Keyboard, Platform, TextInput } from "react-native";
import { SheetRoomContext } from "./bottom-sheet/use-sheet-room";
import { SettingsTextEdit } from "./settings-text-edit";

const onSave = jest.fn();
const onChangeText = jest.fn();

beforeEach(() => {
  onSave.mockReset();
  onChangeText.mockReset();
});

test("shows the hint, count, and keeps Save disabled until dirty", async () => {
  await renderWithI18n(
    <SettingsTextEdit
      value="Weekend meetup"
      onChangeText={onChangeText}
      accessibilityLabel="Event name"
      hint="Shown on the roll."
      saveLabel="Save"
      onSave={onSave}
      isDirty={false}
      isSubmitting={false}
      maxLength={100}
    />,
  );

  expect(screen.getByLabelText("Event name")).toHaveDisplayValue("Weekend meetup");
  expect(screen.getByText("Shown on the roll.")).toBeOnTheScreen();
  expect(screen.getByLabelText("14 of 100 characters")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("saves when there is something to save", async () => {
  await renderWithI18n(
    <SettingsTextEdit
      value="Bring a jacket"
      onChangeText={onChangeText}
      accessibilityLabel="Description"
      hint="Shown on the envelope."
      saveLabel="Save"
      onSave={onSave}
      isDirty
      isSubmitting={false}
    />,
  );

  await userEvent.setup().press(screen.getByRole("button", { name: "Save" }));
  expect(onSave).toHaveBeenCalledTimes(1);
});

test("shows an error", async () => {
  await renderWithI18n(
    <SettingsTextEdit
      value=""
      onChangeText={onChangeText}
      accessibilityLabel="Event name"
      hint="Hint"
      error="Give the event a name"
      saveLabel="Save"
      onSave={onSave}
      isDirty={false}
      isSubmitting={false}
    />,
  );

  expect(screen.getByText("Give the event a name")).toBeOnTheScreen();
});

test("an error takes the place kept for it, so nothing on the sheet moves", async () => {
  const sheet = (error?: string) => (
    <SettingsTextEdit
      value="Ada"
      onChangeText={onChangeText}
      accessibilityLabel="Name"
      hint="Hint"
      error={error}
      saveLabel="Save"
      onSave={onSave}
      isDirty
      isSubmitting={false}
      maxLength={100}
    />
  );
  const { rerender } = await renderWithI18n(sheet());
  const field = screen.root!.children[0] as typeof screen.root & object;
  const parts = [screen.root!.children.length, field.children.length];

  await rerender(sheet("Couldn’t save your name"));

  expect(screen.getByText("Couldn’t save your name")).toBeOnTheScreen();
  expect([screen.root!.children.length, field.children.length]).toEqual(parts);
});

test("the keyboard stays up while it saves", async () => {
  await renderWithI18n(
    <SettingsTextEdit
      value="Ada"
      onChangeText={onChangeText}
      accessibilityLabel="Name"
      saveLabel="Save"
      onSave={onSave}
      isDirty
      isSubmitting
    />,
  );
  expect(screen.getByLabelText("Name").props.editable).not.toBe(false);
});

test("in a sheet, Save is in the footer, so a long text or the keyboard never hides it", async () => {
  const { body, footer } = await renderInSheet(
    <SettingsTextEdit
      value="Bring a jacket"
      onChangeText={onChangeText}
      accessibilityLabel="Description"
      hint="Shown on the invite."
      saveLabel="Save"
      onSave={onSave}
      isDirty
      isSubmitting={false}
    />,
  );
  expect(body.getByLabelText("Description")).toBeOnTheScreen();
  expect(body.queryByRole("button", { name: "Save" })).toBeNull();

  await userEvent.setup().press(footer.getByRole("button", { name: "Save" }));
  expect(onSave).toHaveBeenCalledTimes(1);
});

const failedSheet = () =>
  renderInSheet(
    <SettingsTextEdit
      value="Bring a jacket"
      onChangeText={onChangeText}
      accessibilityLabel="Description"
      saveError="Couldn’t update the description. Try again."
      saveLabel="Save"
      onSave={onSave}
      isDirty
      isSubmitting={false}
    />,
  );

test("why a save failed is above Save in the footer, and is read out", async () => {
  const say = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => {});
  const { body, footer } = await failedSheet();
  expect(footer.getByRole("alert")).toHaveTextContent("Couldn’t update the description. Try again.");
  expect(body.queryByRole("alert")).toBeNull();
  expect(say).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenCalledWith("Couldn’t update the description. Try again.", { queue: true });
  say.mockRestore();
});

describe("the keyboard after a failed save", () => {
  const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 332, height } } });
  const bodyIs = (height: number) => fireEvent(screen.getByTestId("sheet-body"), "layout", layout(height));
  /** Opens the sheet with the message drawn, in a body this tall. */
  const failIn = async (height: number) => {
    const { body, footer } = await failedSheet();
    await fireEvent(body.getByLabelText("Description"), "layout", layout(110));
    await bodyIs(height);
    await fireEvent(footer.getByRole("alert"), "layout", layout(33));
  };
  let close: jest.SpyInstance;
  beforeEach(() => {
    close = jest.spyOn(Keyboard, "dismiss").mockImplementation(() => {});
  });
  afterEach(() => close.mockRestore());

  test("closes when the text doesn't fit above the message, and stays at the next tap", async () => {
    await failIn(22);
    expect(close).toHaveBeenCalledTimes(1);

    await bodyIs(200);
    await bodyIs(22);
    expect(close).toHaveBeenCalledTimes(1);
  });

  test("stays at the next tap when it was down as the save failed", async () => {
    await failIn(150);
    await bodyIs(22);
    expect(close).not.toHaveBeenCalled();
  });
});

describe("the keyboard as the sheet opens", () => {
  const sheet = (atRest: boolean) => (
    <SheetRoomContext value={{ height: 200, overflow: 0, keepHeight: () => undefined, atRest }}>
      <SettingsTextEdit
        value="Ada"
        onChangeText={onChangeText}
        accessibilityLabel="Name"
        saveLabel="Save"
        onSave={onSave}
        isDirty={false}
        isSubmitting={false}
      />
    </SheetRoomContext>
  );
  afterEach(() => jest.restoreAllMocks());

  test("on Android it is asked for once the sheet stands still, and not again after a drag", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    const { rerender } = await renderWithI18n(sheet(false));
    const focus = jest.spyOn(TextInput.prototype as { focus: () => void }, "focus");
    expect(screen.getByLabelText("Name").props.autoFocus).toBe(false);
    expect(focus).not.toHaveBeenCalled();

    await rerender(sheet(true));
    expect(focus).toHaveBeenCalledTimes(1);

    await rerender(sheet(false));
    await rerender(sheet(true));
    expect(focus).toHaveBeenCalledTimes(1);
  });

  test("on the iPhone it comes up with the sheet", async () => {
    await renderWithI18n(sheet(false));
    expect(screen.getByLabelText("Name").props.autoFocus).toBe(true);
  });
});
