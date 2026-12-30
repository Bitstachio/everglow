import "@/testing/photo-cropper-mock";
import { renderWithI18n } from "@/testing/render";
import { act, screen, userEvent } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { BackHandler } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import AccountSettingsScreen from "./account-settings-screen";

jest.mock("expo-router", () => ({
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    useEffect(callback, [callback]);
  },
}));

const mockEditName = jest.fn();
const mockEditUsername = jest.fn();

const mockScreen = {
  user: { id: "user-1" } as object | null,
  card: {
    title: "Joined Oct 2026",
    fields: [
      {
        label: "Name",
        value: "Ada Lovelace",
        showEdit: true,
        onEdit: mockEditName,
        editAccessibilityLabel: "Edit name",
      },
      {
        label: "Username",
        value: "@ada",
        showEdit: true,
        onEdit: mockEditUsername,
        editAccessibilityLabel: "Edit username",
      },
    ],
    accessibilityLabel: "Your profile: Ada Lovelace, @ada",
  },
  email: "ada@example.com" as string | undefined,
  usageLabel: "Usage",
  usageValue: "1 / 2 events" as string | undefined,
  notificationsValue: "On" as string | undefined,
  blockedCount: 2 as number | undefined,
  isLoading: false,
  isChangingPassword: false,
  signOutVisible: false,
  signOutBody: "Your events and photos stay. Sign in again any time.",
  edit: {
    editing: null as "username" | null,
    opensOn: null as string | null,
    displayName: "Ada Lovelace",
    cancel: jest.fn(),
    nameVisible: false,
    nameForm: { control: {}, formState: { isDirty: false, isSubmitting: false, errors: {} } },
    onSaveName: jest.fn(),
    cancelName: jest.fn(),
    usernameForm: { control: {}, formState: { isDirty: false, isSubmitting: false, errors: {} } },
    username: "ada",
    usernameView: { kind: "idle" as const },
    onLeaveUsername: jest.fn(),
    usernameSaveError: undefined as string | undefined,
    onSaveUsername: jest.fn(),
    availability: {
      status: "idle" as const,
      username: "ada",
      reason: null,
      message: null,
      canSubmit: false,
      suggestions: [],
    },
    hasAvatar: false,
    isUpdatingAvatar: false,
    onChangePhoto: jest.fn(),
    avatarMenu: {
      visible: false,
      title: "",
      options: [],
      asking: null,
      onChoose: jest.fn(),
      onClose: jest.fn(),
      onClosed: jest.fn(),
    },
    avatarCrop: {
      photo: null as { uri: string; width: number; height: number } | null,
      onCancel: jest.fn(),
      onUse: jest.fn(),
    },
  },
  onBack: jest.fn(),
  onOpenPassword: jest.fn(),
  onOpenUsage: jest.fn(),
  onOpenNotifications: jest.fn(),
  onOpenBlocked: jest.fn(),
  onOpenTerms: jest.fn(),
  onOpenPrivacy: jest.fn(),
  contactEmail: "hello@everglow.social",
  onContactUs: jest.fn(),
  onOpenChildSafety: jest.fn(),
  onSignOut: jest.fn(),
  onCloseSignOut: jest.fn(),
  onConfirmSignOut: jest.fn(),
  onDeleteAccount: jest.fn(),
};

jest.mock("../hooks/use-profile-screen", () => ({ useProfileScreen: () => mockScreen }));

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
  mockScreen.user = { id: "user-1" };
  mockScreen.isLoading = false;
  mockScreen.isChangingPassword = false;
  mockScreen.signOutVisible = false;
  mockScreen.edit.editing = null;
  mockScreen.edit.usernameForm.formState.isSubmitting = false;
  mockScreen.edit.avatarCrop.photo = null;
});

test("a picked profile photo is framed in the round crop, with Use and Cancel", async () => {
  await renderScreen();
  expect(screen.queryByText("Move and scale")).not.toBeOnTheScreen();

  mockScreen.edit.avatarCrop.photo = { uri: "file://IMG_0001.HEIC", width: 3024, height: 4032 };
  await renderScreen();
  expect(screen.getByText("Move and scale")).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Use" }));
  // The stand-in cropper reports the 300-point circle, unmoved, over the whole photo.
  expect(mockScreen.edit.avatarCrop.onUse).toHaveBeenCalledWith(expect.objectContaining({ width: expect.any(Number) }));
  await userEvent.setup().press(screen.getByRole("button", { name: "Cancel" }));
  expect(mockScreen.edit.avatarCrop.onCancel).toHaveBeenCalled();
});

test("there is a way back while the profile loads", async () => {
  mockScreen.isLoading = true;
  await renderScreen();

  expect(screen.getByTestId("screen-state-loading")).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(mockScreen.onBack).toHaveBeenCalledTimes(1);
});

test("shows the lab card and the index", async () => {
  await renderScreen();
  expect(screen.getByRole("header", { name: "You" })).toBeOnTheScreen();
  expect(screen.getByText("Ada Lovelace")).toBeOnTheScreen();
  expect(screen.getByText("@ada")).toBeOnTheScreen();
  expect(screen.getByText("Joined Oct 2026")).toBeOnTheScreen();
  expect(screen.getByLabelText("Email, ada@example.com")).toBeOnTheScreen();
  // The email has no endpoint to change it yet (EV-155), so it is not a button.
  expect(screen.queryByRole("button", { name: /^Email/ })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: /^Username/ })).not.toBeOnTheScreen();
});

test.each([
  ["Edit name", "onEditName"],
  ["Edit username", "onEditUsername"],
  ["Password", "onOpenPassword"],
  ["Usage, 1 / 2 events", "onOpenUsage"],
  ["Notifications, On", "onOpenNotifications"],
  ["Blocked people, 2", "onOpenBlocked"],
  ["Terms of use", "onOpenTerms"],
  ["Privacy", "onOpenPrivacy"],
  ["Contact us, hello@everglow.social", "onContactUs"],
  ["Child safety", "onOpenChildSafety"],
  ["Sign out", "onSignOut"],
  ["Delete account", "onDeleteAccount"],
  ["Back", "onBack"],
] as const)("%s is tappable", async (name, handler) => {
  const handlers = {
    onEditName: mockEditName,
    onEditUsername: mockEditUsername,
    onOpenPassword: mockScreen.onOpenPassword,
    onOpenUsage: mockScreen.onOpenUsage,
    onOpenNotifications: mockScreen.onOpenNotifications,
    onOpenBlocked: mockScreen.onOpenBlocked,
    onOpenTerms: mockScreen.onOpenTerms,
    onOpenPrivacy: mockScreen.onOpenPrivacy,
    onContactUs: mockScreen.onContactUs,
    onOpenChildSafety: mockScreen.onOpenChildSafety,
    onSignOut: mockScreen.onSignOut,
    onDeleteAccount: mockScreen.onDeleteAccount,
    onBack: mockScreen.onBack,
  };
  await renderScreen();
  await userEvent.setup().press(screen.getByRole("button", { name }));
  expect(handlers[handler]).toHaveBeenCalledTimes(1);
});

test("Password waits while Auth0's page opens", async () => {
  mockScreen.isChangingPassword = true;
  await renderScreen();
  // Nothing to press meanwhile, but it doesn't look switched off.
  const row = screen.getByLabelText("Password, Opening…");
  expect(row).toBeEnabled();
  expect(row).toHaveProp("className", expect.not.stringContaining("opacity"));
  expect(screen.queryByRole("button", { name: /^Password/ })).not.toBeOnTheScreen();
});

test("the sign-out slip names the account and says nothing is lost", async () => {
  mockScreen.signOutVisible = true;
  await renderScreen();
  expect(screen.getByRole("header", { name: "Sign out?" })).toBeOnTheScreen();
  expect(screen.getByText("Your events and photos stay. Sign in again any time.")).toBeOnTheScreen();
  const user = userEvent.setup();
  // The index row is under the slip; the slip's leader is the last "Sign out".
  const leaders = screen.getAllByRole("button", { name: "Sign out" });
  await user.press(leaders[leaders.length - 1]);
  expect(mockScreen.onConfirmSignOut).toHaveBeenCalledTimes(1);
  await user.press(screen.getByRole("button", { name: "Cancel" }));
  expect(mockScreen.onCloseSignOut).toHaveBeenCalledTimes(1);
});

test("back button and Android back do not cancel while username edit is submitting", async () => {
  type Handler = Parameters<typeof BackHandler.addEventListener>[1];
  const handlers = new Set<Handler>();
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
    handlers.add(handler);
    return { remove: () => handlers.delete(handler) };
  });

  mockScreen.edit.editing = "username";
  mockScreen.edit.usernameForm.formState.isSubmitting = true;
  await renderScreen();

  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  const results: (boolean | null | undefined)[] = [];
  await act(async () => {
    handlers.forEach((handler) => results.push(handler({} as Parameters<Handler>[0])));
  });

  expect(results).toEqual([true]);
  expect(mockScreen.edit.cancel).not.toHaveBeenCalled();
});
