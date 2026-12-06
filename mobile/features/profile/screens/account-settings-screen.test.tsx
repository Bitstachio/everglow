import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import AccountSettingsScreen from "./account-settings-screen";

const mockEditName = jest.fn();
const mockEditUsername = jest.fn();

const mockScreen = {
  user: { id: "user-1" } as object | null,
  card: {
    title: "Profile · joined Oct 2026",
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
    accessibilityLabel: "Your lab card: Ada Lovelace, @ada",
  },
  email: "ada@example.com" as string | undefined,
  planRows: [
    { id: "plan", label: "Free plan", value: "1 / 2 events" as string | undefined },
    { id: "members", label: "People per event", value: "30" as string | undefined },
    { id: "storage", label: "Storage per event", value: "3 GB" as string | undefined },
  ],
  blockedCount: 2 as number | undefined,
  isLoading: false,
  isChangingPassword: false,
  signOutVisible: false,
  edit: {
    editing: null,
    cancel: jest.fn(),
    hasAvatar: false,
    isUpdatingAvatar: false,
    onChangePhoto: jest.fn(),
  },
  onBack: jest.fn(),
  onOpenPassword: jest.fn(),
  onOpenBlocked: jest.fn(),
  onOpenTerms: jest.fn(),
  onOpenPrivacy: jest.fn(),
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
  mockScreen.isChangingPassword = false;
  mockScreen.signOutVisible = false;
});

test("shows the lab card and the index", async () => {
  await renderScreen();
  expect(screen.getByRole("header", { name: "You" })).toBeOnTheScreen();
  expect(screen.getByText("Ada Lovelace")).toBeOnTheScreen();
  expect(screen.getByText("@ada")).toBeOnTheScreen();
  expect(screen.getByText("Profile · joined Oct 2026")).toBeOnTheScreen();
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
  ["Blocked people, 2", "onOpenBlocked"],
  ["Terms of use", "onOpenTerms"],
  ["Privacy", "onOpenPrivacy"],
  ["Sign out", "onSignOut"],
  ["Delete account", "onDeleteAccount"],
  ["Back", "onBack"],
] as const)("%s is tappable", async (name, handler) => {
  const handlers = {
    onEditName: mockEditName,
    onEditUsername: mockEditUsername,
    onOpenPassword: mockScreen.onOpenPassword,
    onOpenBlocked: mockScreen.onOpenBlocked,
    onOpenTerms: mockScreen.onOpenTerms,
    onOpenPrivacy: mockScreen.onOpenPrivacy,
    onSignOut: mockScreen.onSignOut,
    onDeleteAccount: mockScreen.onDeleteAccount,
    onBack: mockScreen.onBack,
  };
  await renderScreen();
  await userEvent.setup().press(screen.getByRole("button", { name }));
  expect(handlers[handler]).toHaveBeenCalledTimes(1);
});

test("the plan's limits are rows on the index that open nothing", async () => {
  await renderScreen();
  for (const label of ["Free plan, 1 / 2 events", "People per event, 30", "Storage per event, 3 GB"]) {
    expect(screen.getByLabelText(label)).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: label })).not.toBeOnTheScreen();
  }
});

test("Password waits while Auth0's page opens", async () => {
  mockScreen.isChangingPassword = true;
  await renderScreen();
  expect(screen.getByRole("button", { name: "Password, Opening…" })).toBeDisabled();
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
