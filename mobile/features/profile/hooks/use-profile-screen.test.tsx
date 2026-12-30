import { I18nProvider } from "@/providers/i18n-provider";
import { act, renderHook } from "@testing-library/react-native";
import { Linking } from "react-native";
import { useProfileScreen } from "./use-profile-screen";

const mockNavigate = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
jest.mock("expo-router", () => ({
  router: {
    navigate: (path: string) => mockNavigate(path),
    back: () => mockBack(),
    replace: (path: string) => mockReplace(path),
    canGoBack: () => mockCanGoBack,
  },
}));
let mockNotifications: { isOn?: boolean; onPress: jest.Mock } = { onPress: jest.fn() };
jest.mock("@/features/notifications/hooks/use-notifications-row", () => ({
  useNotificationsRow: () => mockNotifications,
}));
let mockUnsentCount = 0;
jest.mock("@/features/events/lib/upload-queue", () => ({ useUnsentPhotoCount: () => mockUnsentCount }));
let mockSub = "auth0|user-1";
const mockUseProfileCard = jest.fn((_options?: unknown) => ({
  card: { title: "Joined Oct 2026", fields: [], accessibilityLabel: "" },
}));
const mockStartName = jest.fn();
const mockStartUsername = jest.fn();
jest.mock("./use-profile-card", () => ({
  useProfileCard: (options?: unknown) => mockUseProfileCard(options),
}));
jest.mock("./use-profile-card-edit", () => ({
  useProfileCardEdit: () => ({
    editing: null,
    startName: mockStartName,
    startUsername: mockStartUsername,
  }),
}));

const mockLogout = jest.fn();
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({
    user: { id: "user-1", details: { username: "ada", name: "Ada" } },
    identity: { sub: mockSub, email: "ada@example.com" },
    logout: mockLogout,
    isLoading: false,
    isSuspended: false,
  }),
}));
let mockLimit: number | null = 2;
let mockActive = 1;
jest.mock("../api/queries", () => ({
  useBlocksQuery: () => ({ data: [{ userId: "u2" }, { userId: "u3" }] }),
  useMyLimitsQuery: () => ({
    data: { plan: "FREE", limits: { activeEvents: mockLimit }, usage: { activeEvents: mockActive } },
  }),
}));
const mockChangePassword = jest.fn();
jest.mock("./use-change-password", () => ({
  useChangePassword: () => ({
    canChangePassword: mockSub.startsWith("auth0|"),
    isChangingPassword: false,
    handleChangePassword: mockChangePassword,
  }),
}));

const mockOpenBrowser = jest.fn();
jest.mock("expo-web-browser", () => ({ openBrowserAsync: (url: string) => mockOpenBrowser(url) }));

beforeEach(() => {
  jest.clearAllMocks();
  mockLogout.mockResolvedValue(undefined);
  mockSub = "auth0|user-1";
  mockUnsentCount = 0;
  mockCanGoBack = true;
  mockLimit = 2;
  mockActive = 1;
});

test.each([
  ["onOpenUsage", "/usage"],
  ["onOpenBlocked", "/blocked-people"],
  ["onDeleteAccount", "/delete-account"],
] as const)("%s opens %s", async (handler, path) => {
  const { result } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  result.current[handler]();
  expect(mockNavigate).toHaveBeenCalledWith(path);
});

test.each([
  ["onOpenTerms", "https://everglow.social/en/terms"],
  ["onOpenPrivacy", "https://everglow.social/en/privacy"],
  ["onOpenChildSafety", "https://everglow.social/en/child-safety"],
] as const)("%s opens the website's page in the in-app browser", async (handler, url) => {
  const { result } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  result.current[handler]();
  expect(mockOpenBrowser).toHaveBeenCalledWith(url);
  expect(mockNavigate).not.toHaveBeenCalled();
});

test("Contact us starts an email to the website's address", async () => {
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  const { result } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  result.current.onContactUs();
  expect(openURL).toHaveBeenCalledWith("mailto:hello@everglow.social");
});

test("an email and password account opens Auth0's page for Password", async () => {
  const { result } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  result.current.onOpenPassword?.();
  expect(mockChangePassword).toHaveBeenCalledTimes(1);
  expect(mockNavigate).not.toHaveBeenCalled();
});

test("an Apple or Google account's Password names the provider and opens nothing", async () => {
  mockSub = "apple|001.abc";
  const { result, rerender } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  expect(result.current.passwordProvider).toBe("Managed by Apple");
  expect(result.current.onOpenPassword).toBeUndefined();

  mockSub = "google-oauth2|1234";
  await rerender({});
  expect(result.current.passwordProvider).toBe("Managed by Google");
  expect(result.current.onOpenPassword).toBeUndefined();
  expect(mockNavigate).not.toHaveBeenCalled();
});

test("an email and password account's Password row has no provider value", async () => {
  const { result } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  expect(result.current.passwordProvider).toBeUndefined();
});

test("Sign out asks on a slip first, then signs out", async () => {
  const { result } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  expect(result.current.signOutVisible).toBe(false);
  await act(() => result.current.onSignOut());
  expect(result.current.signOutVisible).toBe(true);
  expect(mockLogout).not.toHaveBeenCalled();
  await act(() => result.current.onConfirmSignOut());
  expect(result.current.signOutVisible).toBe(false);
  expect(mockLogout).toHaveBeenCalledTimes(1);
});

test.each([
  [0, "Your events and photos stay. Sign in again any time."],
  [
    1,
    "1 photo is still waiting to be added, and won’t be if you sign out. Everything else stays. Sign in again any time.",
  ],
  [
    3,
    "3 photos are still waiting to be added, and won’t be if you sign out. Everything else stays. Sign in again any time.",
  ],
])("the sign-out slip says what is lost with %i photos waiting", async (count, body) => {
  mockUnsentCount = count;
  const { result } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  expect(result.current.signOutBody).toBe(body);
});

test("Back returns Home when there is nothing to go back to", async () => {
  mockCanGoBack = false;
  const { result } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  result.current.onBack();
  expect(mockReplace).toHaveBeenCalledWith("/events");
});

test("name and username pencils edit on this screen", async () => {
  await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  expect(mockUseProfileCard).toHaveBeenCalledWith({
    onEditName: mockStartName,
    onEditUsername: mockStartUsername,
  });
});

test("shows the sign-in email, usage and blocked count", async () => {
  const { result } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  expect(result.current.email).toBe("ada@example.com");
  expect(result.current.usageLabel).toBe("Usage");
  expect(result.current.usageValue).toBe("1 / 2 events");
  expect(result.current.blockedCount).toBe(2);
});

test.each([
  [1, "1 event"],
  [4, "4 events"],
])("shows how many events run when the account has no cap: %i", async (active, value) => {
  mockLimit = null;
  mockActive = active;
  const { result } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  expect(result.current.usageValue).toBe(value);
});

test.each([
  ["nothing until the phone has said", undefined, undefined],
  ["On", true, "On"],
  ["Off", false, "Off"],
])("the Notifications row says %s", async (_label, isOn, value) => {
  mockNotifications = { isOn, onPress: jest.fn() };
  const { result } = await renderHook(() => useProfileScreen(), { wrapper: I18nProvider });
  expect(result.current.notificationsValue).toBe(value);
  result.current.onOpenNotifications();
  expect(mockNotifications.onPress).toHaveBeenCalledTimes(1);
});
