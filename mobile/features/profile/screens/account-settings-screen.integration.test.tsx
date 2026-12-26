import "@/testing/photo-cropper-mock";
// Integration tests compose the real screen with its data hooks.
// eslint-disable-next-line no-restricted-imports
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithI18n } from "@/testing/render";
import { screen, userEvent, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
// Observe the native alert boundary without replacing screen hooks.
// eslint-disable-next-line no-restricted-imports
import { Alert } from "react-native";
import AccountSettingsScreen from "./account-settings-screen";

const mockCreateTicket = jest.fn();
const mockOpenTicket = jest.fn();
const mockSessionStillValid = jest.fn();
const mockEndExpiredSession = jest.fn();
const mockReplace = jest.fn();
const mockNavigate = jest.fn();
const mockBack = jest.fn();
const mockCanGoBack = jest.fn();
let mockAuth0Sub: string | undefined = "auth0|user-1";
const defaultUser = {
  id: "user-1",
  isOnboarded: true,
  details: { name: "Ada Lovelace", username: "ada.lovelace" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
let mockUser: typeof defaultUser | null = defaultUser;
let mockAuthLoading = false;

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  blocksControllerList: () => Promise.resolve({ data: { data: { items: [] } } }),
  usersControllerGetMyLimits: () =>
    Promise.resolve({
      data: {
        data: {
          plan: "FREE",
          limits: { activeEvents: 2 },
          usage: { activeEvents: 1 },
          nextClosingEvent: null,
          newEvent: {
            plan: "FREE",
            galleryWindowOptions: [3, 7, 14, 30],
            defaultGalleryWindowDays: 30,
            latestDate: "2027-12-01",
          },
        },
      },
    }),
  usersControllerCreatePasswordChangeTicket: (...args: unknown[]) => mockCreateTicket(...args),
  usersControllerRemoveMe: jest.fn(),
  usersControllerUpdateMe: jest.fn(),
}));
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({
    user: mockUser,
    identity: mockAuth0Sub ? { sub: mockAuth0Sub, email: "ada@example.com" } : null,
    logout: jest.fn(),
    endExpiredSession: () => mockEndExpiredSession(),
    isLoading: mockAuthLoading,
    isSuspended: false,
    updateUser: jest.fn(),
  }),
}));
jest.mock("@/lib/auth0", () => ({
  openPasswordChangeTicket: (...args: unknown[]) => mockOpenTicket(...args),
  sessionStillValid: (...args: unknown[]) => mockSessionStillValid(...args),
}));
jest.mock("@/lib/auth0-identity", () => ({
  isDatabaseIdentity: (sub: string | null | undefined) => typeof sub === "string" && sub.startsWith("auth0|"),
  socialProvider: () => "apple",
}));
jest.mock("expo-router", () => ({
  router: {
    back: (...args: unknown[]) => mockBack(...args),
    canGoBack: () => mockCanGoBack(),
    navigate: (...args: unknown[]) => mockNavigate(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
  },
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    useEffect(callback, [callback]);
  },
}));

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const renderScreen = async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  return renderWithI18n(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <QueryClientProvider client={client}>
        <AccountSettingsScreen />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth0Sub = "auth0|user-1";
  mockUser = defaultUser;
  mockAuthLoading = false;
  mockCanGoBack.mockReturnValue(true);
  mockCreateTicket.mockResolvedValue({
    data: { data: { ticketUrl: "https://auth0.example/ticket" }, meta: {} },
  });
  mockOpenTicket.mockResolvedValue({ type: "success", url: "everglowmobile://password-change/result" });
  mockSessionStillValid.mockResolvedValue(true);
  mockEndExpiredSession.mockResolvedValue(undefined);
});

test("Change Password mints a ticket and opens the Auth0 hosted page", async () => {
  await renderScreen();

  await userEvent.setup().press(screen.getByRole("button", { name: "Password" }));

  await waitFor(() => {
    expect(mockCreateTicket).toHaveBeenCalledWith(expect.objectContaining({ throwOnError: true }));
  });
  await waitFor(() => {
    expect(mockOpenTicket).toHaveBeenCalledWith("https://auth0.example/ticket");
  });
  expect(mockEndExpiredSession).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
});

test("expired credentials after the change end the session through the auth context", async () => {
  mockSessionStillValid.mockResolvedValue(false);
  await renderScreen();

  await userEvent.setup().press(screen.getByRole("button", { name: "Password" }));

  await waitFor(() => {
    expect(mockEndExpiredSession).toHaveBeenCalledTimes(1);
  });
});

test("a social account's Password row names the provider and isn't a button", async () => {
  mockAuth0Sub = "apple|001.abc";
  await renderScreen();

  const row = await screen.findByLabelText("Password, Managed by Apple");
  expect(row).not.toHaveProp("accessibilityRole", "button");
  expect(screen.queryByRole("button", { name: /^Password/ })).not.toBeOnTheScreen();
  await userEvent.setup().press(row);
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(mockCreateTicket).not.toHaveBeenCalled();
});

test("the lab card shows name and username, and Usage opens from the index", async () => {
  await renderScreen();

  expect(await screen.findByText("Ada Lovelace")).toBeOnTheScreen();
  expect(screen.getByText("@ada.lovelace")).toBeOnTheScreen();
  expect(screen.queryByText(/running/)).not.toBeOnTheScreen();

  await userEvent.setup().press(await screen.findByRole("button", { name: "Usage, 1 / 2 events" }));
  expect(mockNavigate).toHaveBeenCalledWith("/usage");
});

test("ticket failures surface an alert without opening the browser", async () => {
  mockCreateTicket.mockRejectedValue(new Error("Auth0 unavailable"));
  await renderScreen();

  await userEvent.setup().press(screen.getByRole("button", { name: "Password" }));

  await waitFor(() => {
    expect(alert).toHaveBeenCalledWith("Could not change password", "Please try again.");
  });
  expect(mockOpenTicket).not.toHaveBeenCalled();
});

test("Account settings can be left while loading", async () => {
  mockAuthLoading = true;
  await renderScreen();

  expect(screen.getByTestId("screen-state-loading")).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});
