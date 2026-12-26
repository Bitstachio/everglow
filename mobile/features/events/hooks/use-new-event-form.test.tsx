import { Button } from "@/components/ui/button";
import { RuledInput } from "@/components/ui/ruled-input";
import { createApiError } from "@/lib/api/errors";
import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import { Controller } from "react-hook-form";
import { Text, View } from "react-native";
import { buildEvent } from "../testing/fixtures";
import type { NewEventResponseDto } from "../types";
import { useNewEventForm } from "./use-new-event-form";

const mockCreate = jest.fn();
jest.mock("../api/mutations", () => ({ useCreateEventMutation: () => ({ mutateAsync: mockCreate }) }));
jest.mock("expo-localization", () => ({
  getLocales: () => [{ languageTag: "en-CA", languageCode: "en" }],
  getCalendars: () => [{ timeZone: "America/Toronto" }],
}));

const NEW_EVENT: NewEventResponseDto = {
  plan: "FREE",
  galleryWindowOptions: [3, 7, 14, 30],
  defaultGalleryWindowDays: 14,
  latestDate: "2027-10-19",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The request keys sent so far, one per try. */
const sentKeys = () => mockCreate.mock.calls.map(([body]: [{ requestKey?: string }]) => body.requestKey);

const Probe = ({
  newEvent = NEW_EVENT,
  onCreated = jest.fn(),
  onLimitReached,
}: {
  newEvent?: NewEventResponseDto;
  onCreated?: () => void;
  onLimitReached?: () => void;
}) => {
  const { form, onSubmit } = useNewEventForm({ newEvent, onCreated, onLimitReached });
  const { errors } = form.formState;
  const error = errors.title?.message ?? errors.root?.server?.message;
  return (
    <View>
      <Controller
        control={form.control}
        name="title"
        render={({ field }) => (
          <RuledInput size="name" value={field.value} onChangeText={field.onChange} accessibilityLabel="Name" />
        )}
      />
      <Controller
        control={form.control}
        name="description"
        render={({ field }) => (
          <RuledInput size="line" value={field.value} onChangeText={field.onChange} accessibilityLabel="Line" />
        )}
      />
      <Button title="Pick a week" onPress={() => form.setValue("galleryWindowDays", 7, { shouldDirty: true })} />
      <Button title="Load" onPress={onSubmit} />
      {error ? <Text accessibilityRole="alert">{error}</Text> : null}
    </View>
  );
};

beforeEach(() => {
  // A new form starts on today's date, so the day must not change during a test.
  jest.useFakeTimers({
    now: new Date("2026-10-19T12:00:00Z"),
    doNotFake: [
      "hrtime",
      "nextTick",
      "performance",
      "queueMicrotask",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "requestIdleCallback",
      "cancelIdleCallback",
      "setImmediate",
      "clearImmediate",
      "setInterval",
      "clearInterval",
      "setTimeout",
      "clearTimeout",
    ],
  });
  mockCreate.mockReset().mockResolvedValue(buildEvent({ id: "roll-1" }));
});

afterEach(() => jest.useRealTimers());

test("creates the roll with the trimmed name, the calendar day and the plan's default film", async () => {
  const onCreated = jest.fn();
  await renderWithI18n(<Probe onCreated={onCreated} />);
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Name"), "  Nadia turns 30  ");
  await user.press(screen.getByRole("button", { name: "Load" }));

  expect(mockCreate).toHaveBeenCalledWith({
    title: "Nadia turns 30",
    date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    timezone: "America/Toronto",
    galleryWindowDays: 14,
    requestKey: expect.stringMatching(UUID),
  });
  expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: "roll-1" }));
});

test("sends the line for guests and the film the organizer picked", async () => {
  await renderWithI18n(<Probe />);
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Name"), "Nadia turns 30");
  await user.paste(screen.getByLabelText("Line"), "  Bring a jacket  ");
  await user.press(screen.getByRole("button", { name: "Pick a week" }));
  await user.press(screen.getByRole("button", { name: "Load" }));

  expect(mockCreate).toHaveBeenCalledWith(
    expect.objectContaining({ description: "Bring a jacket", galleryWindowDays: 7 }),
  );
});

test("leaves the length to the API on a plan that never closes", async () => {
  await renderWithI18n(<Probe newEvent={{ ...NEW_EVENT, galleryWindowOptions: [], defaultGalleryWindowDays: null }} />);
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Load" }));

  expect(mockCreate).toHaveBeenCalledWith({
    title: "Nadia turns 30",
    date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    timezone: "America/Toronto",
    requestKey: expect.stringMatching(UUID),
  });
});

test("asks for a name before loading", async () => {
  await renderWithI18n(<Probe />);
  await userEvent.setup().press(screen.getByRole("button", { name: "Load" }));

  expect((await screen.findAllByText("Give the event a name")).length).toBeGreaterThan(0);
  expect(mockCreate).not.toHaveBeenCalled();
});

test("keeps the roll and says why when it didn't load", async () => {
  mockCreate.mockRejectedValueOnce(new Error("Network unavailable"));
  const onCreated = jest.fn();
  await renderWithI18n(<Probe onCreated={onCreated} />);
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Load" }));

  expect(await screen.findByText("The event didn’t open. Try again.")).toBeOnTheScreen();
  expect(screen.getByLabelText("Name")).toHaveDisplayValue("Nadia turns 30");
  expect(onCreated).not.toHaveBeenCalled();

  await user.press(screen.getByRole("button", { name: "Load" }));
  expect(mockCreate).toHaveBeenCalledTimes(2);
  expect(onCreated).toHaveBeenCalledTimes(1);
});

test("reports a refused create when every roll the plan allows is running", async () => {
  mockCreate.mockRejectedValueOnce(
    createApiError("Active event limit reached", { status: 403, code: "ACTIVE_EVENT_LIMIT_REACHED" }),
  );
  const onLimitReached = jest.fn();
  await renderWithI18n(<Probe onLimitReached={onLimitReached} />);
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Load" }));

  expect(onLimitReached).toHaveBeenCalledTimes(1);
});

test("repeats the key when the same event is tried again, so a lost answer can't make two", async () => {
  mockCreate.mockRejectedValueOnce(createApiError("Network unavailable"));
  await renderWithI18n(<Probe />);
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Load" }));
  await user.press(screen.getByRole("button", { name: "Load" }));

  const [first, second] = sentKeys();
  expect(first).toMatch(UUID);
  expect(second).toBe(first);
});

test("takes a new key when the details changed, and the old one again when they are changed back", async () => {
  mockCreate.mockRejectedValue(createApiError("Network unavailable"));
  await renderWithI18n(<Probe />);
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Load" }));
  await user.paste(screen.getByLabelText("Line"), "Bring a jacket");
  await user.press(screen.getByRole("button", { name: "Load" }));
  await user.clear(screen.getByLabelText("Line"));
  await user.press(screen.getByRole("button", { name: "Load" }));

  const [first, changed, back] = sentKeys();
  expect(changed).toMatch(UUID);
  expect(changed).not.toBe(first);
  expect(back).toBe(first);
});

test("repeats the key of a lost answer when the same event is typed again in a new form", async () => {
  const typeAndLoad = async () => {
    const user = userEvent.setup();
    await user.paste(screen.getByLabelText("Name"), "Sam & Jo");
    await user.press(screen.getByRole("button", { name: "Load" }));
  };
  mockCreate.mockRejectedValueOnce(createApiError("Network unavailable"));
  const { unmount } = await renderWithI18n(<Probe />);
  await typeAndLoad();
  await unmount();

  // Turned away before the API looked at the key: the first try may still have made the event.
  mockCreate.mockRejectedValueOnce(createApiError("Too many requests", { status: 429 }));
  const second = await renderWithI18n(<Probe />);
  await typeAndLoad();
  await second.unmount();

  const third = await renderWithI18n(<Probe />);
  await typeAndLoad();
  await third.unmount();

  // Answered now, so the same details are another event.
  await renderWithI18n(<Probe />);
  await typeAndLoad();

  const [lost, refused, answered, next] = sentKeys();
  expect(lost).toMatch(UUID);
  expect(refused).toBe(lost);
  expect(answered).toBe(lost);
  expect(next).toMatch(UUID);
  expect(next).not.toBe(lost);
});

test("takes a new key in a new form after a refusal, which made nothing", async () => {
  mockCreate.mockRejectedValueOnce(createApiError("Too many requests", { status: 429 }));
  const { unmount } = await renderWithI18n(<Probe />);
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Name"), "A picnic");
  await user.press(screen.getByRole("button", { name: "Load" }));
  await unmount();

  await renderWithI18n(<Probe />);
  await user.paste(screen.getByLabelText("Name"), "A picnic");
  await user.press(screen.getByRole("button", { name: "Load" }));

  const [refused, next] = sentKeys();
  expect(next).toMatch(UUID);
  expect(next).not.toBe(refused);
});

test("takes a new key once the event the old one made is gone", async () => {
  mockCreate.mockRejectedValueOnce(createApiError("Request key used", { status: 409, code: "EVENT_REQUEST_KEY_USED" }));
  await renderWithI18n(<Probe />);
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Load" }));
  await user.press(screen.getByRole("button", { name: "Load" }));

  const [used, next] = sentKeys();
  expect(next).toMatch(UUID);
  expect(next).not.toBe(used);
});
