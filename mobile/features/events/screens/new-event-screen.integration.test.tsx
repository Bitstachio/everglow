import "../testing/native-mocks";
// The integration harness supplies the real data provider.
// eslint-disable-next-line no-restricted-imports
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiError, createConnectionError, toApiError } from "@/lib/api/errors";
import { renderWithI18n } from "@/testing/render";
import { act, fireEvent, screen, userEvent, waitFor } from "@testing-library/react-native";
// Observe the native alert boundary without replacing screen hooks.
// eslint-disable-next-line no-restricted-imports
import { Alert, ScrollView, TextInput, type AlertButton } from "react-native";
import NewEventScreen from "./new-event-screen";
// Seed the limits cache at the integration boundary.
import { profileKeys } from "@/features/profile/api/keys";
import { buildEvent, deferred } from "../testing/fixtures";

const mockCreate = jest.fn();
const mockLimits = jest.fn();
const mockReplace = jest.fn();
const mockNavigate = jest.fn();
const mockBack = jest.fn();

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
const mockMintCover = jest.fn();
const mockConfirmCover = jest.fn();
jest.mock("@/lib/api/generated", () => ({
  eventsControllerCreate: (...args: unknown[]) => mockCreate(...args),
  eventsControllerCreateCoverUploadUrl: (...args: unknown[]) => mockMintCover(...args),
  eventsControllerConfirmCoverUpload: (...args: unknown[]) => mockConfirmCover(...args),
  usersControllerGetMyLimits: (...args: unknown[]) => mockLimits(...args),
  eventsControllerFindAll: (...args: unknown[]) => mockFindAll(...args),
  photosControllerListPhotos: (...args: unknown[]) => mockListPhotos(...args),
}));
// Native boundaries: the photo picker, the on-device crop and the byte upload.
jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: () =>
    Promise.resolve({ canceled: false, assets: [{ uri: "file://picked.heic", width: 4032, height: 3024 }] }),
}));
const mockPrepareCover = jest.fn((..._args: unknown[]) =>
  Promise.resolve({ uri: "file://cover.jpg", contentType: "image/jpeg" }),
);
jest.mock("../lib/cover-image", () => ({
  COVER_ASPECT: [16, 9],
  prepareCoverImage: (...args: unknown[]) => mockPrepareCover(...args),
}));
jest.mock("@/lib/api/upload-file", () => ({
  uploadFile: async ({ contentType, mint }: { contentType: string; mint: (file: unknown) => Promise<unknown> }) => {
    await mint({ contentType, sizeBytes: 2048 });
    return { uploadId: "upload-1" };
  },
}));
const mockDispatch = jest.fn();
const mockFindAll = jest.fn();
const mockListPhotos = jest.fn();
let mockPrevent: { prevent: boolean; callback: (event: { data: { action: unknown } }) => void };
/** Comes back to New event from a screen opened over it. */
let mockReturnToScreen: () => void = () => undefined;
/** False once the form was left. */
let mockInFront = true;
jest.mock("expo-router", () => ({
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    useEffect(() => {
      mockReturnToScreen = callback;
      callback();
    }, [callback]);
  },
  useRouter: () => ({ replace: mockReplace, navigate: mockNavigate, back: mockBack }),
  useNavigation: () => ({ dispatch: mockDispatch, isFocused: () => mockInFront }),
}));
// React Navigation asks this before the screen goes, by Close, a swipe or the system back.
jest.mock("expo-router/react-navigation", () => ({
  usePreventRemove: (prevent: boolean, callback: typeof mockPrevent.callback) => {
    mockPrevent = { prevent, callback };
  },
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

// Sunday 1 November 2026, 09:41 on the device's clock.
const NOW = new Date(2026, 10, 1, 9, 41);

const limits = (newEvent: Record<string, unknown> = {}, account: Record<string, unknown> = {}) => ({
  data: {
    data: {
      plan: "FREE",
      limits: { activeEvents: 2 },
      usage: { activeEvents: 0 },
      nextClosingEvent: null,
      ...account,
      newEvent: {
        plan: "FREE",
        galleryWindowOptions: [3, 7, 14, 30],
        defaultGalleryWindowDays: 14,
        latestDate: "2027-11-01",
        ...newEvent,
      },
    },
  },
});

const renderScreen = async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });
  await renderWithI18n(
    <QueryClientProvider client={client}>
      <NewEventScreen />
    </QueryClientProvider>,
  );
  await screen.findByText("Duration");
};

beforeEach(() => {
  mockInFront = true;
  // Only the clock is fake; React Query and userEvent keep real timers.
  jest.useFakeTimers({
    now: NOW,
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
  mockCreate.mockReset().mockResolvedValue({ data: { data: buildEvent({ id: "roll-1" }) } });
  mockLimits.mockReset().mockResolvedValue(limits());
  mockReplace.mockReset();
  mockNavigate.mockReset();
  mockBack.mockReset();
  mockDispatch.mockReset();
  mockFindAll.mockReset().mockResolvedValue({ data: { data: [] } });
  mockListPhotos.mockReset().mockResolvedValue({ data: { data: { items: [] } } });
  mockMintCover.mockReset().mockResolvedValue({
    data: { data: { uploadId: "upload-1", uploadUrl: "https://upload.example.com/1", expiresAt: "2030-01-01" } },
  });
  mockConfirmCover.mockReset().mockResolvedValue({ data: { data: buildEvent({ id: "roll-1" }) } });
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test("labels a new roll for today with the plan's default film", async () => {
  await renderScreen();

  expect(screen.getByText("Name")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Add a cover" })).toBeOnTheScreen();
  // With large text it takes a second line.
  expect(screen.getByText("Add a cover").props.numberOfLines).toBeUndefined();
  expect(screen.getByRole("button", { name: "When it starts: Today. Change" })).toBeOnTheScreen();
  expect(screen.getAllByRole("radio").map((box) => box.props.accessibilityLabel)).toEqual([
    "3 days, until Tue, 3 Nov",
    "7 days, until Sat, 7 Nov",
    "14 days, until Sat, 14 Nov",
    "30 days, until Mon, 30 Nov",
  ]);
  expect(screen.getByRole("radio", { name: /^14 days/ })).toBeChecked();
  expect(screen.getByText("Photos kept until Sat, 14 Nov, then deleted for everyone")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Create the event" })).toBeDisabled();
});

test("names the roll, sets when it happens and the film, then opens it", async () => {
  await renderScreen();
  const user = userEvent.setup();

  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("radio", { name: /^7 days/ }));
  expect(screen.getByRole("radio", { name: /^7 days/ })).toBeChecked();

  await user.press(screen.getByRole("button", { name: /^When it starts: Today/ }));
  expect(screen.getByText("November 2026")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Sat, 7 Nov" }));

  expect(await screen.findByRole("button", { name: "When it starts: Sat, 7 Nov. Change" })).toBeOnTheScreen();
  expect(screen.getByText(/Photos kept until Fri, 13 Nov/)).toBeOnTheScreen();

  await user.press(screen.getByRole("button", { name: "Create the event" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events/roll-1/invite?ready=1"));
  expect(mockCreate).toHaveBeenCalledWith({
    body: {
      title: "Nadia turns 30",
      date: "2026-11-07",
      timezone: "America/Toronto",
      galleryWindowDays: 7,
      requestKey: expect.any(String),
    },
    throwOnError: true,
  });
  // The new roll counts toward the account's active rolls, so the limits load again.
  await waitFor(() => expect(mockLimits).toHaveBeenCalledTimes(2));
});

test("a long name wraps while it is typed, and Return still goes on to the description", async () => {
  await renderScreen();
  const field = screen.getByLabelText("Event name");
  expect(field).toHaveProp("multiline", true);
  expect(field).toHaveProp("submitBehavior", "submit");
});

const whenField = (day: string) => screen.findByRole("button", { name: `When it starts: ${day}. Change` });
const calendar = () => screen.queryByTestId("date-picker-months", { includeHiddenElements: true });

test("one tap on a day chooses it and closes the calendar, with the day lit until it has gone", async () => {
  await renderScreen();
  const user = userEvent.setup();

  await user.press(await whenField("Today"));
  expect(screen.queryByRole("button", { name: /^Set / })).toBeNull();
  await user.press(screen.getByRole("button", { name: "Sat, 7 Nov" }));
  expect(screen.getByRole("button", { name: "Sat, 7 Nov", includeHiddenElements: true })).toBeSelected();

  // Only that day: the 14 days it stays open aren't shaded.
  const dayAfter = screen.getByRole("button", { name: "Sun, 8 Nov", includeHiddenElements: true });
  expect(dayAfter.children[0]).toHaveProp("className", expect.not.stringContaining("bg-sprocket"));

  expect(await whenField("Sat, 7 Nov")).toBeOnTheScreen();
  await waitFor(() => expect(calendar()).toBeNull());
});

test("closing the calendar without a tap on a day changes nothing", async () => {
  await renderScreen();
  const user = userEvent.setup();

  await user.press(await whenField("Today"));
  await user.press(screen.getAllByLabelText("Dismiss")[0]);
  expect(await whenField("Today")).toBeOnTheScreen();
});

test("a tap on the day already chosen closes the calendar and leaves nothing to throw away", async () => {
  await renderScreen();
  const user = userEvent.setup();

  await user.press(await whenField("Today"));
  await user.press(screen.getByRole("button", { name: "Sun, 1 Nov" }));
  await waitFor(() => expect(calendar()).toBeNull());
  expect(await whenField("Today")).toBeOnTheScreen();
  expect(mockPrevent.prevent).toBe(false);
});

test("an event for today says it opens right away and then locks, one for a later day doesn't", async () => {
  await renderScreen();
  const user = userEvent.setup();
  const warning = "It opens right away. The date and duration can’t change after that.";
  expect(screen.getByText(warning)).toBeOnTheScreen();

  await user.press(await whenField("Today"));
  await user.press(screen.getByRole("button", { name: "Mon, 2 Nov" }));
  expect(await whenField("Tomorrow")).toBeOnTheScreen();
  expect(screen.queryByText(warning)).toBeNull();
});

/** Opens the first photo's menu and picks a photo from the library, which opens the cover crop. */
const pickCover = async () => {
  const alert = jest.mocked(Alert.alert);
  alert.mockClear();
  await userEvent.setup().press(screen.getByRole("button", { name: "Add a cover" }));
  const buttons = (alert.mock.calls[0]?.[2] ?? []) as AlertButton[];
  await act(async () => {
    buttons.find((button) => button.text === "Choose from Photos")?.onPress?.();
  });
  expect(await screen.findByText("Move and scale")).toBeOnTheScreen();
};

/** Picks a photo and uses it as framed. */
const chooseCover = async () => {
  await pickCover();
  await userEvent.setup().press(screen.getByRole("button", { name: "Use" }));
};

test("frames the first frame at 16:9 before using it, or leaves it empty on cancel", async () => {
  await renderScreen();

  await pickCover();
  await userEvent.setup().press(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByText("Move and scale")).not.toBeOnTheScreen());
  expect(screen.getByRole("button", { name: "Add a cover" })).toBeOnTheScreen();
  expect(mockPrepareCover).not.toHaveBeenCalled();

  await chooseCover();
  expect(await screen.findByRole("button", { name: "Change the cover" })).toBeOnTheScreen();
  // Unmoved, the frame is the middle of the 4032 × 3024 photo at 16:9.
  expect(mockPrepareCover).toHaveBeenCalledWith(
    { uri: "file://picked.heic", width: 4032, height: 3024 },
    expect.objectContaining({ width: 4032, height: 2268, originX: 0, originY: 378 }),
  );
});

test("adds a first frame and uploads it once the roll is loaded", async () => {
  await renderScreen();
  expect(screen.getByRole("button", { name: "Add a cover" })).toBeOnTheScreen();

  await chooseCover();
  expect(await screen.findByRole("button", { name: "Change the cover" })).toBeOnTheScreen();

  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events/roll-1/invite?ready=1"));
  expect(mockMintCover).toHaveBeenCalledWith(
    expect.objectContaining({ path: { eventId: "roll-1" }, body: { contentType: "image/jpeg", sizeBytes: 2048 } }),
  );
  expect(mockConfirmCover).toHaveBeenCalledWith(
    expect.objectContaining({ path: { eventId: "roll-1" }, body: { uploadId: "upload-1" } }),
  );
  expect(Alert.alert).not.toHaveBeenCalledWith("The cover didn’t take", expect.any(String));
});

test("loads the roll even when its first frame didn't take", async () => {
  mockConfirmCover.mockRejectedValue(new Error("Network unavailable"));
  await renderScreen();
  await chooseCover();
  await screen.findByRole("button", { name: "Change the cover" });

  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events/roll-1/invite?ready=1"));
  expect(Alert.alert).toHaveBeenCalledWith(
    "The cover didn’t take",
    "The event is ready. Add the cover from its settings.",
  );
  expect(screen.queryByText("The event didn’t open. Try again.")).not.toBeOnTheScreen();
});

test.each([
  [
    "a cover that fails",
    new Error("Refused"),
    ["Couldn’t add a cover to Nadia turns 30", "The event is ready. Add the cover from its settings."],
  ],
  [
    "a cover whose last step never left the phone",
    createConnectionError(new Error("offline")),
    ["Couldn’t add a cover to Nadia turns 30", "The event is ready. Add the cover from its settings."],
  ],
  [
    "a cover without an answer",
    toApiError({ request: {} }),
    ["We couldn’t confirm the cover of Nadia turns 30 was added", "The event is ready. Check its cover in settings."],
  ],
])("%s after the form was left is said by name, and nothing opens", async (_case, error, words) => {
  const confirm = deferred<never>();
  const created = buildEvent({ id: "roll-1", title: "Nadia turns 30" });
  mockCreate.mockResolvedValue({ data: { data: created } });
  mockFindAll.mockResolvedValue({ data: { data: [created] } });
  mockConfirmCover.mockReturnValue(confirm.promise);
  await renderScreen();
  await chooseCover();
  await screen.findByRole("button", { name: "Change the cover" });
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));
  await waitFor(() => expect(mockConfirmCover).toHaveBeenCalled());
  jest.mocked(Alert.alert).mockClear();

  mockInFront = false;
  await screen.unmount();
  await act(async () => confirm.reject(error));

  await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
  expect(jest.mocked(Alert.alert).mock.calls).toEqual([words]);
  expect(mockReplace).not.toHaveBeenCalled();
});

test("a cover without an answer isn't said to have failed, and the event is loaded again", async () => {
  mockConfirmCover.mockRejectedValue(toApiError({ request: {} }));
  await renderScreen();
  await chooseCover();
  await screen.findByRole("button", { name: "Change the cover" });
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  mockFindAll.mockClear();
  await user.press(screen.getByRole("button", { name: "Create the event" }));

  await waitFor(() =>
    expect(Alert.alert).toHaveBeenCalledWith(
      "We couldn’t confirm the cover was added",
      "The event is ready. Check its cover in settings.",
    ),
  );
  // Once for the new event, once for its cover.
  expect(mockFindAll).toHaveBeenCalledTimes(2);
});

test("tries again after a lost answer with the same key, and adds the cover once", async () => {
  mockCreate.mockRejectedValueOnce(createApiError("Network unavailable"));
  await renderScreen();
  await chooseCover();
  await screen.findByRole("button", { name: "Change the cover" });
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));
  expect(await screen.findByText("Network unavailable")).toBeOnTheScreen();
  expect(mockMintCover).not.toHaveBeenCalled();

  await user.press(screen.getByRole("button", { name: "Create the event" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events/roll-1/invite?ready=1"));
  const [first, second] = mockCreate.mock.calls.map(([{ body }]: [{ body: { requestKey?: string } }]) => body);
  expect(first.requestKey).toEqual(expect.any(String));
  expect(second).toEqual(first);
  expect(mockConfirmCover).toHaveBeenCalledTimes(1);
});

test("the field being typed in is scrolled above the keyboard", async () => {
  await renderScreen();
  jest.spyOn(TextInput.State, "currentlyFocusedInput").mockReturnValue({
    measureLayout: (_content: unknown, report: (...box: number[]) => void) => report(0, 400, 350, 112),
  } as unknown as ReturnType<typeof TextInput.State.currentlyFocusedInput>);
  jest.mocked(ScrollView.prototype as unknown as { getInnerViewRef: jest.Mock }).getInnerViewRef.mockReturnValue({});
  const scrollTo = jest.spyOn(ScrollView.prototype, "scrollTo").mockImplementation(() => {});

  await fireEvent(screen.getByLabelText("Event name"), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 300 } },
  });

  expect(scrollTo).toHaveBeenCalledWith({ y: 400 + 112 + 16 - 300 });
  jest.restoreAllMocks();
});

test("sends the description, with its line breaks", async () => {
  await renderScreen();
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.paste(screen.getByLabelText("Description, optional"), "Weekend in Lisbon.\nBring a jacket.");

  await user.press(screen.getByRole("button", { name: "Create the event" }));
  await waitFor(() =>
    expect(mockCreate).toHaveBeenCalledWith({
      body: expect.objectContaining({ description: "Weekend in Lisbon.\nBring a jacket." }),
      throwOnError: true,
    }),
  );
});

test("offers only the days the API allows", async () => {
  mockLimits.mockResolvedValue(limits({ latestDate: "2026-11-20" }));
  await renderScreen();
  const user = userEvent.setup();

  await user.press(screen.getByRole("button", { name: /^When it starts/ }));
  expect(screen.getByRole("button", { name: "Sat, 21 Nov, can’t be picked" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Fri, 20 Nov" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Previous month" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Next month" })).toBeDisabled();
});

test("chooses the plan's default film when the limits are already loaded", async () => {
  mockLimits.mockResolvedValue(limits({ defaultGalleryWindowDays: 7 }));
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: 0 } },
  });
  client.setQueryData(profileKeys.limits(), limits({ defaultGalleryWindowDays: 7 }).data.data);
  await renderWithI18n(
    <QueryClientProvider client={client}>
      <NewEventScreen />
    </QueryClientProvider>,
  );

  expect(screen.getByRole("radio", { name: /^7 days/ })).toBeChecked();
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));
  await waitFor(() =>
    expect(mockCreate).toHaveBeenCalledWith({
      body: expect.objectContaining({ galleryWindowDays: 7 }),
      throwOnError: true,
    }),
  );
});

test("shows any other length the API offers", async () => {
  mockLimits.mockResolvedValue(limits({ galleryWindowOptions: [3, 90], defaultGalleryWindowDays: 90 }));
  await renderScreen();

  expect(screen.getByRole("radio", { name: /^90 days, until/ })).toBeChecked();
});

test("keeps the roll and says so when it didn't load", async () => {
  const pending = deferred<unknown>();
  mockCreate.mockReturnValueOnce(pending.promise);
  await renderScreen();
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));

  expect(screen.getByLabelText("Event name").props.editable).not.toBe(false);
  pending.reject(new Error("Network unavailable"));

  expect(await screen.findByText("The event didn’t open. Try again.")).toBeOnTheScreen();
  expect(screen.getByLabelText("Event name")).toHaveDisplayValue("Nadia turns 30");
  expect(mockReplace).not.toHaveBeenCalled();
});

test("disables duration options while creating, and ignores edits without closing the keyboard", async () => {
  mockCreate.mockReturnValueOnce(deferred<unknown>().promise);
  await renderScreen();
  const user = userEvent.setup();
  const nameField = screen.getByLabelText("Event name");
  const descriptionField = screen.getByLabelText("Description, optional");

  await user.paste(nameField, "Nadia turns 30");
  await user.paste(descriptionField, "Weekend in Lisbon");
  await user.press(screen.getByRole("button", { name: "Create the event" }));

  for (const option of screen.getAllByRole("radio")) {
    expect(option).toBeDisabled();
  }
  await user.press(screen.getByRole("radio", { name: /^7 days/ }));
  expect(screen.getByRole("radio", { name: /^14 days/ })).toBeChecked();
  expect(screen.getByRole("radio", { name: /^7 days/ })).not.toBeChecked();

  expect(nameField.props.editable).not.toBe(false);
  expect(descriptionField.props.editable).not.toBe(false);
  await user.type(nameField, "!");
  await user.type(descriptionField, "!");
  expect(nameField).toHaveDisplayValue("Nadia turns 30");
  expect(descriptionField).toHaveDisplayValue("Weekend in Lisbon");
});

test("scrolls a covered description field into view when the keyboard shrinks the form", async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype, "scrollTo").mockImplementation(() => {});
  jest.spyOn(TextInput.State, "currentlyFocusedInput").mockReturnValue({
    measureLayout: (_content: unknown, report: (...box: number[]) => void) => report(0, 420, 350, 40),
  } as unknown as ReturnType<typeof TextInput.State.currentlyFocusedInput>);

  await renderScreen();
  const descriptionField = screen.getByLabelText("Description, optional");
  await fireEvent(descriptionField, "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 300 } },
  });

  expect(scrollTo).toHaveBeenCalledWith({ y: 420 + 40 + 16 - 300 });
});

test("waits for the film, and offers to try again if it can't be had", async () => {
  const first = deferred<unknown>();
  mockLimits.mockReturnValueOnce(first.promise);
  await renderWithI18n(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
      <NewEventScreen />
    </QueryClientProvider>,
  );
  expect(screen.getByTestId("new-event-loading")).toBeOnTheScreen();
  first.reject(new Error("Network unavailable"));

  expect(await screen.findByText("Didn’t load")).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("button", { name: "When it starts: Today. Change" })).toBeOnTheScreen();
});

test("offline, the options say so instead of spinning", async () => {
  onlineManager.setOnline(false);
  try {
    await renderWithI18n(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}
      >
        <NewEventScreen />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("No connection")).toBeOnTheScreen();
    expect(screen.getByRole("alert")).toHaveTextContent("Check your Wi-Fi or mobile data, then try again.");
  } finally {
    await act(async () => onlineManager.setOnline(true));
  }
});

const back = { type: "GO_BACK" };

/** What React Navigation does as the screen is about to go: ask the screen first. */
const leaveScreen = () =>
  act(() => {
    if (mockPrevent.prevent) mockPrevent.callback({ data: { action: back } });
    else mockDispatch(back);
  });

test("closes an empty roll without asking", async () => {
  await renderScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Close" }));
  expect(mockBack).toHaveBeenCalledTimes(1);

  await leaveScreen();
  expect(screen.queryByText("Throw this event away?")).not.toBeOnTheScreen();
  expect(mockDispatch).toHaveBeenCalledWith(back);
});

test("asks before throwing away a roll with anything filled in", async () => {
  await renderScreen();
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");

  await leaveScreen();
  expect(await screen.findByText("Throw this event away?")).toBeOnTheScreen();
  expect(screen.getByText("Nothing has been created. You can start again any time.")).toBeOnTheScreen();
  // The label drops its edit link while a slip is over it.
  expect(screen.getByText("Today", { includeHiddenElements: true })).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Keep editing" }));
  expect(mockDispatch).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Event name")).toHaveDisplayValue("Nadia turns 30");

  await leaveScreen();
  await user.press(await screen.findByRole("button", { name: "Throw it away" }));
  expect(mockDispatch).toHaveBeenCalledWith(back);
});

test("asks with the action first and the way out second, and dismissing keeps the draft", async () => {
  await renderScreen();
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await leaveScreen();
  await screen.findByText("Throw this event away?");

  const buttons = screen.getAllByRole("button").map((button) => button.props.accessibilityLabel as string);
  expect(buttons.slice(-2)).toEqual(["Throw it away", "Keep editing"]);

  await user.press(screen.getAllByRole("button", { name: "Dismiss" })[0]!);
  expect(mockDispatch).not.toHaveBeenCalled();
  expect(await screen.findByLabelText("Event name")).toHaveDisplayValue("Nadia turns 30");
});

const NOTHING_CREATED = "Nothing has been created. You can start again any time.";
const MAY_EXIST = "The event may have been created, or may still be. Check your events before you create it again.";

test.each([
  ["no answer", createApiError("Network unavailable", { cause: { request: {} } })],
  ["a gateway timeout", createApiError("Something went wrong", { status: 504 })],
])("after %s, closing says the event may have been created", async (_, error) => {
  mockCreate.mockRejectedValueOnce(error);
  await renderScreen();
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));
  await screen.findByRole("alert");

  await leaveScreen();
  expect(await screen.findByText("Leave this page?")).toBeOnTheScreen();
  expect(screen.getByText(MAY_EXIST)).toBeOnTheScreen();
  expect(screen.queryByText(NOTHING_CREATED)).not.toBeOnTheScreen();

  await user.press(screen.getByRole("button", { name: "Leave" }));
  expect(mockDispatch).toHaveBeenCalledWith(back);
});

test("while the event is being created, closing says it may have been", async () => {
  mockCreate.mockReturnValueOnce(deferred<unknown>().promise);
  await renderScreen();
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));

  await leaveScreen();
  expect(await screen.findByText(MAY_EXIST)).toBeOnTheScreen();
});

test("after hearing the event was already created, closing doesn't say nothing was", async () => {
  mockCreate.mockRejectedValueOnce(createApiError("Request key used", { status: 409, code: "EVENT_REQUEST_KEY_USED" }));
  await renderScreen();
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));
  await screen.findByRole("alert");

  await leaveScreen();
  expect(await screen.findByText(MAY_EXIST)).toBeOnTheScreen();
  expect(screen.queryByText(NOTHING_CREATED)).not.toBeOnTheScreen();
});

test("after a refusal, closing says nothing has been created", async () => {
  mockCreate.mockRejectedValueOnce(createApiError("Too many requests", { status: 429 }));
  await renderScreen();
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "A picnic");
  await user.press(screen.getByRole("button", { name: "Create the event" }));
  await screen.findByRole("alert");

  await leaveScreen();
  expect(await screen.findByText(NOTHING_CREATED)).toBeOnTheScreen();
});

test("counts a first frame as something to lose", async () => {
  await renderScreen();
  await chooseCover();
  await screen.findByRole("button", { name: "Change the cover" });

  await leaveScreen();
  expect(await screen.findByText("Throw this event away?")).toBeOnTheScreen();
});

test("goes without asking once the roll is loaded", async () => {
  await renderScreen();
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events/roll-1/invite?ready=1"));

  await leaveScreen();
  expect(mockDispatch).toHaveBeenCalledWith(back);
  expect(screen.queryByText("Throw this event away?")).not.toBeOnTheScreen();
});

// Two rolls you started: a party that frees a spot on Saturday 14 November, and a wedding coming up.
const party = buildEvent({
  id: "party",
  title: "Nadia turns 30",
  galleryState: "OPEN",
  galleryClosesAt: "2026-11-14T19:00:00.000Z",
});
const wedding = buildEvent({ id: "wedding", title: "Sam & Jo", galleryState: "UPCOMING" });
const full = {
  usage: { activeEvents: 2 },
  nextClosingEvent: { id: "party", title: "Nadia turns 30", galleryClosesAt: party.galleryClosesAt },
};

test("shows the open events as cards instead of the form when the plan's slots are all running", async () => {
  mockLimits.mockResolvedValue(limits({}, full));
  mockFindAll.mockResolvedValue({ data: { data: [party, wedding] } });
  await renderWithI18n(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
      <NewEventScreen />
    </QueryClientProvider>,
  );

  expect(await screen.findByText("Free plan · 2 of 2 running")).toBeOnTheScreen();
  expect(screen.getByText("Limit reached.")).toBeOnTheScreen();
  expect(
    screen.getByText(/A free account runs 2 events at a time\. Once an event ends, a spot opens\./),
  ).toBeOnTheScreen();
  expect(await screen.findByLabelText(/Nadia turns 30,/)).toBeOnTheScreen();
  expect(screen.getByLabelText(/Sam & Jo,/)).toBeOnTheScreen();
  expect(screen.getAllByTestId("event-card")).toHaveLength(2);
  expect(screen.queryByLabelText("Event name")).not.toBeOnTheScreen();
  // The grain is drawn before the cards, so it stays behind them.
  const layers = screen.getAllByTestId(/^(film-grain|event-card)$/, { includeHiddenElements: true });
  expect(layers.map((layer) => layer.props.testID).lastIndexOf("film-grain")).toBe(0);
  expect(mockPrevent.prevent).toBe(false);

  const user = userEvent.setup();
  await user.press(screen.getByLabelText(/Nadia turns 30,/));
  expect(mockNavigate).toHaveBeenCalledWith("/events/party");

  await user.press(screen.getByRole("button", { name: "Back to your events" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("opens the form once an event was ended from the list to make room", async () => {
  mockCreate.mockRejectedValueOnce(
    createApiError("Active event limit reached", { status: 403, code: "ACTIVE_EVENT_LIMIT_REACHED" }),
  );
  await renderScreen();
  mockLimits.mockResolvedValue(limits({}, full));
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));
  expect(await screen.findByText("Free plan · 2 of 2 running")).toBeOnTheScreen();

  mockLimits.mockResolvedValue(limits({}, { usage: { activeEvents: 1 } }));
  await act(async () => mockReturnToScreen());

  expect(await screen.findByLabelText("Event name")).toBeOnTheScreen();
  expect(screen.queryByText("Limit reached.")).not.toBeOnTheScreen();
});

test("shows the open events when the create is refused for the limit", async () => {
  // As the client's interceptor hands it over (`toApiError`).
  mockCreate.mockRejectedValueOnce(
    createApiError("Active event limit reached", { status: 403, code: "ACTIVE_EVENT_LIMIT_REACHED" }),
  );
  await renderScreen();
  mockLimits.mockResolvedValue(limits({}, full));
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  await user.press(screen.getByRole("button", { name: "Create the event" }));

  expect(await screen.findByText("Free plan · 2 of 2 running")).toBeOnTheScreen();
  expect(mockReplace).not.toHaveBeenCalled();
});
