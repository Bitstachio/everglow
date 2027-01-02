import "@/testing/photo-cropper-mock";
import { createApiError } from "@/lib/api/errors";
import { KEYBOARD_HEIGHT, keyboardLift, openKeyboard } from "@/testing/keyboard";
import { pinDate } from "@/testing/pin-date";
import { renderWithI18n } from "@/testing/render";
import { act, fireEvent, screen, userEvent, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { BackHandler } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import AccountSettingsScreen from "./account-settings-screen";

const mockSave = jest.fn();
const mockChangePhoto = jest.fn();
const mockRefreshProfile = jest.fn();

const user = {
  id: "user-1",
  createdAt: "2026-01-01T00:00:00.000Z",
  details: {
    name: "Ada Lovelace",
    username: "ada",
    avatarUrl: null as string | null,
    usernameChangeAvailableAt: null as string | null,
  },
};

jest.mock("@/features/events/lib/upload-queue", () => ({ useUnsentPhotoCount: () => 0 }));
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({
    user,
    identity: { sub: "auth0|user-1", email: "ada@example.com" },
    logout: jest.fn(),
    refreshProfile: () => mockRefreshProfile(),
    isLoading: false,
    isSuspended: false,
  }),
}));
/** Whether You is in front, and how a test says another screen opened over it. */
let mockSetFocused: (focused: boolean) => void = () => undefined;
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect, useState } = jest.requireActual<typeof import("react")>("react");
    const [focused, setFocused] = useState(true);
    mockSetFocused = setFocused;
    useEffect(() => (focused ? callback() : undefined), [callback, focused]);
  },
}));
jest.mock("../api/queries", () => ({
  useBlocksQuery: () => ({ data: [] }),
  useMyLimitsQuery: () => ({
    data: { plan: "FREE", limits: { activeEvents: 2 }, usage: { activeEvents: 1 } },
  }),
}));
jest.mock("../api/mutations", () => ({ useUpdateProfileMutation: () => ({ mutateAsync: mockSave }) }));
jest.mock("../hooks/use-change-password", () => ({
  useChangePassword: () => ({ canChangePassword: true, isChangingPassword: false, handleChangePassword: jest.fn() }),
}));
jest.mock("../hooks/use-change-avatar", () => ({
  useChangeAvatar: () => ({
    hasAvatar: false,
    isUpdatingAvatar: false,
    handleChangeAvatar: mockChangePhoto,
    avatarMenu: {
      visible: false,
      title: "",
      options: [],
      asking: null,
      onChoose: jest.fn(),
      onClose: jest.fn(),
      onClosed: jest.fn(),
    },
    avatarCrop: { photo: null, onCancel: jest.fn(), onUse: jest.fn() },
  }),
}));
jest.mock("../hooks/use-username-availability", () => ({
  useUsernameAvailability: (raw: string, options?: { currentUsername?: string }) => {
    const username = raw.trim().toLowerCase();
    // As in the app, your own username counts as available.
    const isFree = username.length >= 3 || username === options?.currentUsername;
    return {
      status: isFree ? "available" : "idle",
      username,
      reason: null,
      message: null,
      canSubmit: isFree,
      suggestions: [],
    };
  },
}));

// In the app React Compiler draws the panel again only when it is given something new, and a form is always
// the same object. Tests run without the compiler, so here the form is left out of what counts as new.
jest.mock("../components/profile-card-panel", () => {
  const { memo } = jest.requireActual<typeof import("react")>("react");
  const { ProfileCardPanel } = jest.requireActual<typeof import("../components/profile-card-panel")>(
    "../components/profile-card-panel",
  );
  const given = ({ usernameForm: _form, ...props }: Parameters<typeof ProfileCardPanel>[0]) => JSON.stringify(props);
  return { ProfileCardPanel: memo(ProfileCardPanel, (before, after) => given(before) === given(after)) };
});

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const renderScreen = () =>
  renderWithI18n(<AccountSettingsScreen />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <SafeAreaProvider initialMetrics={initialMetrics}>{children}</SafeAreaProvider>
    ),
  });

pinDate("2026-12-15T12:00:00.000Z");

beforeEach(() => {
  jest.clearAllMocks();
  mockSave.mockResolvedValue({});
  user.details.name = "Ada Lovelace";
  user.details.username = "ada";
  user.details.usernameChangeAvailableAt = null;
});

test("name opens in a sheet over You and saves there", async () => {
  const actor = userEvent.setup();
  await renderScreen();

  await actor.press(screen.getByRole("button", { name: "Edit name" }));
  expect(await screen.findByRole("header", { name: "Name" })).toBeOnTheScreen();
  expect(screen.getByText("How your name shows on your photos.")).toBeOnTheScreen();
  // You stays underneath, top bar and all.
  expect(screen.getByRole("header", { name: "You", includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeOnTheScreen();

  const field = screen.getByDisplayValue("Ada Lovelace");
  expect(field).toHaveDisplayValue("Ada Lovelace");
  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();
  await actor.type(field, " L");
  expect(save).toBeEnabled();
  await actor.press(save);

  await waitFor(() => expect(mockSave).toHaveBeenCalledWith({ name: "Ada Lovelace L" }));
  await waitFor(() => expect(screen.queryByRole("header", { name: "Name" })).not.toBeOnTheScreen());
});

test("closing the name sheet drops the draft", async () => {
  const actor = userEvent.setup();
  await renderScreen();

  await actor.press(screen.getByRole("button", { name: "Edit name" }));
  await actor.type(await screen.findByDisplayValue("Ada Lovelace"), " L");
  await actor.press(screen.getAllByLabelText("Dismiss")[0]);
  await waitFor(() => expect(screen.queryByRole("header", { name: "Name" })).not.toBeOnTheScreen());
  expect(mockSave).not.toHaveBeenCalled();

  await actor.press(screen.getByRole("button", { name: "Edit name" }));
  expect(await screen.findByDisplayValue("Ada Lovelace")).toBeOnTheScreen();
});

test("tapping the photo on You changes the photo", async () => {
  const actor = userEvent.setup();
  await renderScreen();

  await actor.press(screen.getByRole("button", { name: "Add a photo" }));
  expect(mockChangePhoto).toHaveBeenCalledTimes(1);
});

test("username edits on the card and submits only that change", async () => {
  const actor = userEvent.setup();
  await renderScreen();

  await actor.press(screen.getByRole("button", { name: "Edit username" }));
  expect(screen.getByRole("header", { name: "Username" })).toBeOnTheScreen();
  expect(screen.getByText("Ada Lovelace")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Save" })).not.toBeOnTheScreen();

  const change = screen.getByRole("button", { name: "Change to @ada" });
  expect(change).toBeDisabled();
  await actor.type(screen.getByLabelText("Username"), ".l");
  expect(screen.getByRole("button", { name: "Change to @ada.l" })).toBeEnabled();
  await actor.press(screen.getByRole("button", { name: "Change to @ada.l" }));

  await waitFor(() => expect(mockSave).toHaveBeenCalledWith({ username: "ada.l" }));
  expect(mockSave).not.toHaveBeenCalledWith(expect.objectContaining({ name: expect.anything() }));
  expect(await screen.findByRole("header", { name: "You" })).toBeOnTheScreen();
});

test.each([
  ["taken meanwhile", { status: 409, code: "USERNAME_TAKEN" }, "@ada.l isn’t available. Try another."],
  ["the server failed", { status: 500 }, "Something went wrong. Try again."],
])("a refused username change says why at once: %s", async (_why, answer, says) => {
  mockSave.mockRejectedValue(createApiError("This username is taken", answer));
  const actor = userEvent.setup();
  await renderScreen();
  await actor.press(screen.getByRole("button", { name: "Edit username" }));
  await actor.type(screen.getByLabelText("Username"), ".l");
  await actor.press(screen.getByRole("button", { name: "Change to @ada.l" }));

  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
  expect(await screen.findByText(says)).toBeOnTheScreen();
});

test("the keyboard's Done doesn't send a username that breaks the rule or isn't free", async () => {
  const actor = userEvent.setup();
  await renderScreen();
  await actor.press(screen.getByRole("button", { name: "Edit username" }));
  const field = screen.getByLabelText("Username");
  await fireEvent.changeText(field, "Ada Lovelace");
  expect(screen.getByText("No spaces")).toBeOnTheScreen();
  await fireEvent(field, "submitEditing");

  // Too short to be checked, so never known to be free.
  await fireEvent.changeText(field, "ad");
  await fireEvent(field, "submitEditing");
  expect(mockSave).not.toHaveBeenCalled();
});

test("a taken username is named without the space a keyboard adds after a suggestion", async () => {
  mockSave.mockRejectedValue(createApiError("Taken", { status: 409, code: "USERNAME_TAKEN" }));
  const actor = userEvent.setup();
  await renderScreen();
  await actor.press(screen.getByRole("button", { name: "Edit username" }));
  await actor.type(screen.getByLabelText("Username"), ".l ");
  await actor.press(screen.getByRole("button", { name: "Change to @ada.l" }));

  expect(await screen.findByText("@ada.l isn’t available. Try another.")).toBeOnTheScreen();
});

test("your own username with a space after it is no change, so nothing is said about it", async () => {
  const actor = userEvent.setup();
  await renderScreen();
  await actor.press(screen.getByRole("button", { name: "Edit username" }));
  await actor.type(screen.getByLabelText("Username"), " ");

  expect(screen.getByLabelText("Username")).toHaveDisplayValue("ada ");
  expect(screen.queryByText("Available")).not.toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Change to @ada" })).toBeDisabled();
});

test("while a username is saved the button waits and typing is ignored, with the keyboard still up", async () => {
  let finish = () => {};
  mockSave.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
  const actor = userEvent.setup();
  await renderScreen();
  await actor.press(screen.getByRole("button", { name: "Edit username" }));
  const field = screen.getByLabelText("Username");
  await actor.type(field, ".l");
  await actor.press(screen.getByRole("button", { name: "Change to @ada.l" }));

  expect(screen.getByRole("button", { name: "Change to @ada.l" })).toBeDisabled();
  await fireEvent.changeText(field, "grace");
  expect(field).toHaveDisplayValue("ada.l");
  expect(field.props.editable).not.toBe(false);
  await act(async () => finish());
});

test("a short username is a hint while typing and a mistake when the field is left", async () => {
  const actor = userEvent.setup();
  await renderScreen();
  await actor.press(screen.getByRole("button", { name: "Edit username" }));
  const field = screen.getByLabelText("Username");
  // Nothing else says it in other words, so there is always just one.
  const tooShort = () => screen.getByText(/at least 3/i);
  await fireEvent.changeText(field, "ab");
  expect(tooShort()).toHaveProp("className", expect.stringContaining("text-edge"));
  expect(tooShort()).not.toHaveProp("className", expect.stringContaining("text-pencil"));

  await fireEvent(field, "blur");
  expect(tooShort()).toHaveProp("className", expect.stringContaining("text-pencil"));

  await fireEvent.changeText(field, "a");
  expect(tooShort()).not.toHaveProp("className", expect.stringContaining("text-pencil"));

  await fireEvent.changeText(field, "abc");
  expect(screen.queryByText(/at least 3/i)).not.toBeOnTheScreen();
});

test("Android's back closes the username editor, but not from under a screen opened over it", async () => {
  type Handler = Parameters<typeof BackHandler.addEventListener>[1];
  const handlers = new Set<Handler>();
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
    handlers.add(handler);
    return { remove: () => handlers.delete(handler) };
  });
  const actor = userEvent.setup();
  await renderScreen();
  await actor.press(screen.getByRole("button", { name: "Edit username" }));
  expect(await screen.findByRole("header", { name: "Username" })).toBeOnTheScreen();
  expect(handlers.size).toBe(1);

  await act(async () => mockSetFocused(false));
  expect(handlers.size).toBe(0);

  await act(async () => mockSetFocused(true));
  await act(async () => handlers.forEach((handler) => handler({} as Parameters<Handler>[0])));
  expect(screen.getByRole("header", { name: "You" })).toBeOnTheScreen();
});

test("the button that changes the username stays above the keyboard", async () => {
  await renderScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Edit username" }));
  await openKeyboard(screen.getByRole("button", { name: "Change to @ada" }));
  expect(keyboardLift(screen.getByRole("button", { name: "Change to @ada" }))).toBe(KEYBOARD_HEIGHT);
});

test("a locked username stays on the card and explains when it opens", async () => {
  user.details.usernameChangeAvailableAt = new Date(2027, 5, 15, 12).toISOString();
  const actor = userEvent.setup();
  await renderScreen();

  await actor.press(screen.getByRole("button", { name: "Edit username" }));

  expect(screen.getByText("@ada")).toBeOnTheScreen();
  expect(screen.queryByLabelText("Username")).not.toBeOnTheScreen();
  expect(screen.getByText(/again on Tue, 15 Jun 2027/)).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: /Change to/ })).not.toBeOnTheScreen();
});

test("back and Android back stay locked while a username change is saving, so a failure still shows", async () => {
  type Handler = Parameters<typeof BackHandler.addEventListener>[1];
  const handlers = new Set<Handler>();
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
    handlers.add(handler);
    return { remove: () => handlers.delete(handler) };
  });
  let failSave: (error: unknown) => void = () => undefined;
  mockSave.mockReturnValue(new Promise<void>((_resolve, reject) => (failSave = reject)));

  const actor = userEvent.setup();
  await renderScreen();
  await actor.press(screen.getByRole("button", { name: "Edit username" }));
  const field = screen.getByLabelText("Username");
  await actor.type(field, ".l");
  await actor.press(screen.getByRole("button", { name: "Change to @ada.l" }));

  await waitFor(() => expect(screen.getByRole("button", { name: "Change to @ada.l" })).toBeDisabled());

  await actor.press(screen.getByRole("button", { name: "Back" }));
  expect(screen.getByRole("header", { name: "Username" })).toBeOnTheScreen();
  expect(field).toHaveDisplayValue("ada.l");

  const results: (boolean | null | undefined)[] = [];
  await act(async () => {
    handlers.forEach((handler) => results.push(handler({} as Parameters<Handler>[0])));
  });
  expect(results).toEqual([true]);
  expect(screen.getByRole("header", { name: "Username" })).toBeOnTheScreen();
  expect(field).toHaveDisplayValue("ada.l");

  await act(async () => failSave(createApiError("Server error", { status: 500 })));
  expect(await screen.findByText("Something went wrong. Try again.")).toBeOnTheScreen();

  await actor.press(screen.getByRole("button", { name: "Back" }));
  expect(screen.getByRole("header", { name: "You" })).toBeOnTheScreen();
});
