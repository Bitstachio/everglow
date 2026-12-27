import { renderWithI18n } from "@/testing/render";
import { renderInSheet } from "@/testing/render-in-sheet";
import { screen, userEvent } from "@testing-library/react-native";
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
