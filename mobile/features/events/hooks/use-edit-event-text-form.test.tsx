import { render, screen, userEvent, waitFor } from "@testing-library/react-native";
import { SettingsTextEdit } from "@/components/ui/settings-text-edit";
import { Controller } from "react-hook-form";
import { buildEvent, deferred } from "../testing/fixtures";
import { EVENT_TEXT_FIELDS, useEditEventTextForm, type EventTextField } from "./use-edit-event-text-form";

const mockMutateAsync = jest.fn();
const mockSuccess = jest.fn();

jest.mock("../api/mutations", () => ({
  useUpdateEventMutation: () => ({ mutateAsync: mockMutateAsync }),
}));

const TextFormProbe = ({ field, initialText }: { field: EventTextField; initialText: string }) => {
  const { form, onSubmit } = useEditEventTextForm({
    eventId: "event-1",
    field,
    initialText,
    onSuccess: mockSuccess,
  });
  return (
    <Controller
      control={form.control}
      name="text"
      render={({ field: input, fieldState }) => (
        <SettingsTextEdit
          value={input.value}
          onChangeText={input.onChange}
          onBlur={input.onBlur}
          accessibilityLabel="Text"
          error={fieldState.error?.message}
          saveError={form.formState.errors.root?.server?.message}
          saveLabel="Save"
          onSave={onSubmit}
          isDirty={form.formState.isDirty}
          isSubmitting={form.formState.isSubmitting}
          maxLength={EVENT_TEXT_FIELDS[field].maxLength}
        />
      )}
    />
  );
};

const renderName = () => render(<TextFormProbe field="title" initialText="Weekend meetup" />);
const renderNote = () => render(<TextFormProbe field="description" initialText="Bring a jacket" />);

const save = (user: ReturnType<typeof userEvent.setup>) => user.press(screen.getByRole("button", { name: "Save" }));

beforeEach(() => {
  mockMutateAsync.mockReset().mockResolvedValue(buildEvent());
  mockSuccess.mockReset();
});

describe("the name", () => {
  test("is saved trimmed", async () => {
    await renderName();
    const user = userEvent.setup();
    await user.paste(screen.getByLabelText("Text"), "  Updated meetup  ");
    await save(user);
    await waitFor(() => expect(mockSuccess).toHaveBeenCalledTimes(1));
    expect(mockMutateAsync).toHaveBeenCalledWith({ title: "Updated meetup" });
  });

  test("can't be blank", async () => {
    await renderName();
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("Text"));
    await user.paste(screen.getByLabelText("Text"), "   ");
    await save(user);
    expect(await screen.findByText("Give the event a name")).toBeOnTheScreen();
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  test("skips the API when it hasn't changed", async () => {
    await renderName();
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("Text"));
    await user.paste(screen.getByLabelText("Text"), "  Weekend meetup  ");
    await save(user);
    await waitFor(() => expect(mockSuccess).toHaveBeenCalledTimes(1));
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  test("keeps the draft after a server error so it can be saved again", async () => {
    mockMutateAsync.mockRejectedValueOnce(new Error("Network unavailable"));
    await renderName();
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("Text"));
    await user.paste(screen.getByLabelText("Text"), "Retry title");
    await save(user);
    expect(await screen.findByText("Couldn’t update the name. Try again.")).toBeOnTheScreen();
    expect(screen.getByLabelText("Text")).toHaveDisplayValue("Retry title");
    expect(mockSuccess).not.toHaveBeenCalled();
    await save(user);
    await waitFor(() => expect(mockSuccess).toHaveBeenCalledTimes(1));
    expect(mockMutateAsync).toHaveBeenCalledTimes(2);
  });

  test("locks Save while the save is in flight", async () => {
    const pending = deferred<unknown>();
    mockMutateAsync.mockReturnValue(pending.promise);
    await renderName();
    const user = userEvent.setup();
    await user.paste(screen.getByLabelText("Text"), " picnic");
    await save(user);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await save(user);
    expect(mockMutateAsync).toHaveBeenCalledTimes(1);
    pending.resolve(buildEvent());
    await waitFor(() => expect(mockSuccess).toHaveBeenCalledTimes(1));
  });
});

describe("the description", () => {
  test("is saved trimmed", async () => {
    await renderNote();
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("Text"));
    await user.paste(screen.getByLabelText("Text"), "  Dress warm  ");
    await save(user);
    await waitFor(() => expect(mockSuccess).toHaveBeenCalledTimes(1));
    expect(mockMutateAsync).toHaveBeenCalledWith({ description: "Dress warm" });
  });

  test("is removed when saved blank", async () => {
    await renderNote();
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("Text"));
    await save(user);
    await waitFor(() => expect(mockSuccess).toHaveBeenCalledTimes(1));
    expect(mockMutateAsync).toHaveBeenCalledWith({ description: null });
  });

  test("says its own error when the save fails, until something is typed", async () => {
    mockMutateAsync.mockRejectedValueOnce(new Error("Network unavailable"));
    await renderNote();
    const user = userEvent.setup();
    await user.paste(screen.getByLabelText("Text"), " please");
    await save(user);
    expect(await screen.findByText("Couldn’t update the description. Try again.")).toBeOnTheScreen();
    await user.paste(screen.getByLabelText("Text"), "Dress warm");
    expect(screen.queryByText("Couldn’t update the description. Try again.")).toBeNull();
  });
});
