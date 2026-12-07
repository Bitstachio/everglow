import "@/testing/photo-cropper-mock";
import { renderWithI18n } from "@/testing/render";
import { screen, userEvent, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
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
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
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
    avatarCrop: { photo: null, onCancel: jest.fn(), onUse: jest.fn() },
  }),
}));
jest.mock("../hooks/use-username-availability", () => ({
  useUsernameAvailability: (raw: string, options?: { currentUsername?: string }) => {
    const username = raw.trim().toLowerCase();
    const changed = username.length >= 3 && username !== (options?.currentUsername ?? "");
    return {
      status: changed ? "available" : "idle",
      username,
      reason: null,
      message: null,
      canSubmit: changed,
      suggestions: [],
    };
  },
}));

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

beforeEach(() => {
  jest.clearAllMocks();
  mockSave.mockResolvedValue({});
  user.details.name = "Ada Lovelace";
  user.details.username = "ada";
  user.details.usernameChangeAvailableAt = null;
});

test("name edits on the card and saves back to You", async () => {
  const actor = userEvent.setup();
  await renderScreen();

  await actor.press(screen.getByRole("button", { name: "Edit name" }));
  expect(screen.getByRole("header", { name: "Name" })).toBeOnTheScreen();
  expect(screen.getByText("@ada")).toBeOnTheScreen();
  expect(screen.queryByLabelText("Email, ada@example.com")).not.toBeOnTheScreen();

  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();
  await actor.type(screen.getByLabelText("Name"), " L");
  expect(save).toBeEnabled();
  await actor.press(save);

  await waitFor(() => expect(mockSave).toHaveBeenCalledWith({ name: "Ada Lovelace L" }));
  expect(await screen.findByLabelText("Email, ada@example.com")).toBeOnTheScreen();
});

test("Cancel drops the name draft and shows the index again", async () => {
  const actor = userEvent.setup();
  await renderScreen();

  await actor.press(screen.getByRole("button", { name: "Edit name" }));
  await actor.type(screen.getByLabelText("Name"), " L");
  await actor.press(screen.getByRole("button", { name: "Cancel" }));

  expect(mockSave).not.toHaveBeenCalled();
  expect(screen.getByRole("header", { name: "You" })).toBeOnTheScreen();
  expect(screen.getByText("Ada Lovelace")).toBeOnTheScreen();
  expect(screen.getByLabelText("Email, ada@example.com")).toBeOnTheScreen();
});

test("name edit does not change the photo", async () => {
  const actor = userEvent.setup();
  await renderScreen();

  await actor.press(screen.getByRole("button", { name: "Edit name" }));
  expect(screen.getByText("How your name shows on your photos.")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Add a photo" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Change photo" })).not.toBeOnTheScreen();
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
