import { SettingsTextEdit } from "@/components/ui/settings-text-edit";
import { renderWithI18n } from "@/testing/render";
import { act, screen, userEvent, waitFor } from "@testing-library/react-native";
import { Controller } from "react-hook-form";
import { createSignInCheckError } from "@/lib/api/errors";
import { Alert } from "react-native";
import { useEditDisplayNameForm } from "./use-edit-display-name-form";

const mockSave = jest.fn();
jest.mock("../api/mutations", () => ({ useUpdateProfileMutation: () => ({ mutateAsync: mockSave }) }));

/** The form with the field and button the sheet on You shows, without the sheet. */
const Probe = ({ initialName = "Ada", onSuccess = jest.fn() }: { initialName?: string; onSuccess?: () => void }) => {
  const { form, onSubmit } = useEditDisplayNameForm({ initialName, onSuccess });
  const { errors, isDirty, isSubmitting } = form.formState;
  return (
    <Controller
      control={form.control}
      name="name"
      render={({ field, fieldState }) => (
        <SettingsTextEdit
          value={field.value}
          onChangeText={field.onChange}
          onBlur={field.onBlur}
          accessibilityLabel="Display Name"
          error={fieldState.error?.message ?? errors.root?.server?.message}
          saveLabel="Save"
          onSave={onSubmit}
          isDirty={isDirty}
          isSubmitting={isSubmitting}
        />
      )}
    />
  );
};

beforeEach(() => {
  mockSave.mockReset();
  mockSave.mockResolvedValue({});
});

const fillName = async (value: string) => {
  const user = userEvent.setup();
  await user.clear(screen.getByLabelText("Display Name"));
  await user.paste(screen.getByLabelText("Display Name"), value);
  return user;
};

test("prefills the display name and disables unchanged Save", async () => {
  await renderWithI18n(<Probe />);
  expect(screen.getByLabelText("Display Name")).toHaveDisplayValue("Ada");
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("saves only the trimmed name and then reports success", async () => {
  const success = jest.fn();
  await renderWithI18n(<Probe onSuccess={success} />);
  const user = await fillName("  Ada Lovelace  ");
  await user.press(screen.getByRole("button", { name: "Save" }));
  expect(mockSave).toHaveBeenCalledWith({ name: "Ada Lovelace" });
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(success).toHaveBeenCalledTimes(1);
});

test.each([
  ["   ", "Your photos need a name"],
  ["a".repeat(256), "255 characters at most"],
])("rejects invalid name %s", async (name, message) => {
  await renderWithI18n(<Probe />);
  const user = await fillName(name);
  await user.press(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(message)).toBeOnTheScreen();
  expect(mockSave).not.toHaveBeenCalled();
});

test("preserves the draft after a failure and allows retry", async () => {
  const success = jest.fn();
  mockSave.mockRejectedValueOnce(new Error("Could not save"));
  await renderWithI18n(<Probe onSuccess={success} />);
  const user = await fillName("Grace");
  await user.press(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t save your card. Try again.");
  expect(screen.getByLabelText("Display Name")).toHaveDisplayValue("Grace");
  expect(success).not.toHaveBeenCalled();
  await user.press(screen.getByRole("button", { name: "Save" }));
  expect(success).toHaveBeenCalledTimes(1);
});

test("saves once and ignores typing while the request is pending", async () => {
  let finish!: () => void;
  mockSave.mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await renderWithI18n(<Probe />);
  const user = await fillName("Grace");
  await user.press(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  // Typing is ignored; the field stays on, so the keyboard stays up.
  await user.paste(screen.getByLabelText("Display Name"), "Grace Hopper");
  expect(screen.getByLabelText("Display Name")).toHaveDisplayValue("Grace");
  await user.press(screen.getByRole("button", { name: "Save" }));
  expect(mockSave).toHaveBeenCalledTimes(1);
  await act(async () => finish());
});

test("updates a pristine form from profile data without replacing a draft", async () => {
  const { rerender } = await renderWithI18n(<Probe initialName="" />);
  await rerender(<Probe initialName="Ada" />);
  expect(screen.getByLabelText("Display Name")).toHaveDisplayValue("Ada");
  await fillName("Grace");
  await rerender(<Probe initialName="Ada Lovelace" />);
  expect(screen.getByLabelText("Display Name")).toHaveDisplayValue("Grace");
});

test("whitespace-only changes close without a request", async () => {
  const success = jest.fn();
  await renderWithI18n(<Probe onSuccess={success} />);
  const user = await fillName(" Ada ");
  await user.press(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(success).toHaveBeenCalledTimes(1));
  expect(mockSave).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("a login that can't be checked offers to sign in again and keeps what was typed", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  mockSave.mockRejectedValue(createSignInCheckError(new Error("Auth0 is busy")));
  const success = jest.fn();
  await renderWithI18n(<Probe onSuccess={success} />);
  const user = await fillName("Ada Lovelace");
  await user.press(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(alert).toHaveBeenCalledWith("Can’t check your sign-in", expect.any(String), expect.any(Array)),
  );
  expect(screen.getByLabelText("Display Name")).toHaveDisplayValue("Ada Lovelace");
  expect(success).not.toHaveBeenCalled();
  alert.mockRestore();
});
