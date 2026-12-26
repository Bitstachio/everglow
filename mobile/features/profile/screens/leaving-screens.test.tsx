import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import AccountDeletedScreen from "./account-deleted-screen";
import AccountSuspendedScreen from "./account-suspended-screen";
import DeleteAccountScreen from "./delete-account-screen";

const mockReplace = jest.fn();
const mockNavigate = jest.fn();
let mockParams: { apple?: string } = {};
jest.mock("expo-router", () => ({
  router: { replace: (href: unknown) => mockReplace(href), navigate: (href: unknown) => mockNavigate(href) },
  useLocalSearchParams: () => mockParams,
}));
let mockUnsentCount = 0;
jest.mock("@/features/events/lib/upload-queue", () => ({ useUnsentPhotoCount: () => mockUnsentCount }));
const mockLogout = jest.fn();
let mockAuthLoading = false;
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ logout: mockLogout, isLoading: mockAuthLoading }) }));
jest.mock("../hooks/use-profile-card", () => ({
  useProfileCard: () => ({
    card: { title: "Joined Oct 2026", fields: [], accessibilityLabel: "Your profile: Ada, @ada" },
  }),
}));

const mockDeleteScreen = {
  unsentCount: 0,
  photos: null as "KEEP" | "DELETE" | null,
  rolls: [
    { id: "e1", title: "Nadia turns 30", fate: "HANDED_OVER" as const },
    { id: "e2", title: "Picnic, just me", fate: "DELETED" as const },
    { id: "e3", title: "On hold", fate: "KEPT_FOR_REVIEW" as const },
  ],
  showEvents: true,
  eventsFailure: null as { offline: boolean; message: string } | null,
  retryingEvents: false,
  isDeleting: false,
  onChoosePhotos: jest.fn(),
  onRetryEvents: jest.fn(),
  onDelete: jest.fn(),
  onBack: jest.fn(),
};
jest.mock("../hooks/use-delete-account-screen", () => ({ useDeleteAccountScreen: () => mockDeleteScreen }));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const renderScreen = (ui: React.ReactElement) =>
  renderWithI18n(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <SafeAreaProvider initialMetrics={initialMetrics}>{children}</SafeAreaProvider>
    ),
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockAuthLoading = false;
  mockUnsentCount = 0;
  mockDeleteScreen.unsentCount = 0;
  mockDeleteScreen.photos = null;
  mockDeleteScreen.showEvents = true;
  mockDeleteScreen.eventsFailure = null;
  mockDeleteScreen.isDeleting = false;
});

describe("14.11 Delete account", () => {
  test("the danger leader waits for a photos choice", async () => {
    await renderScreen(<DeleteAccountScreen />);
    expect(screen.getByRole("header", { name: "Delete your\naccount?" })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeDisabled();
    expect(screen.getByText("Choose what happens to your photos first")).toBeOnTheScreen();
    await userEvent.setup().press(screen.getByRole("radio", { name: /^Delete them/ }));
    expect(mockDeleteScreen.onChoosePhotos).toHaveBeenCalledWith("DELETE");
  });

  test("once chosen, it says it can't be undone and deletes", async () => {
    mockDeleteScreen.photos = "KEEP";
    await renderScreen(<DeleteAccountScreen />);
    expect(screen.getByRole("radio", { name: /^Leave them/ })).toBeChecked();
    expect(screen.getByText("Can’t be undone · sign-in is removed too")).toBeOnTheScreen();
    await userEvent.setup().press(screen.getByRole("button", { name: "Delete my account" }));
    expect(mockDeleteScreen.onDelete).toHaveBeenCalledTimes(1);
  });

  test("says what happens to each roll you started", async () => {
    await renderScreen(<DeleteAccountScreen />);
    expect(screen.getByLabelText("Nadia turns 30, Stays with the people on it")).toBeOnTheScreen();
    expect(screen.getByLabelText("Picnic, just me, Deleted · no one else on it")).toBeOnTheScreen();
    expect(screen.getByLabelText("On hold, Kept while Everglow reviews it")).toBeOnTheScreen();
  });

  test("says when the rolls couldn't load, and tries again", async () => {
    mockDeleteScreen.eventsFailure = { offline: false, message: "Something went wrong. Try again." };
    await renderScreen(<DeleteAccountScreen />);
    expect(screen.getByText("Didn’t load")).toBeOnTheScreen();
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
    expect(screen.queryByLabelText("Nadia turns 30, Stays with the people on it")).not.toBeOnTheScreen();
    await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
    expect(mockDeleteScreen.onRetryEvents).toHaveBeenCalledTimes(1);
  });

  test("offline, the rolls say so", async () => {
    mockDeleteScreen.eventsFailure = { offline: true, message: "Network error. Please check your connection." };
    await renderScreen(<DeleteAccountScreen />);
    expect(screen.getByText("No connection")).toBeOnTheScreen();
    expect(screen.getByRole("alert")).toHaveTextContent("Check your Wi-Fi or mobile data, then try again.");
  });

  test("leaves the rolls section out when there's nothing in it", async () => {
    mockDeleteScreen.showEvents = false;
    await renderScreen(<DeleteAccountScreen />);
    expect(screen.queryByText("Events you organize alone")).not.toBeOnTheScreen();
  });

  test.each([true, false])("says what is kept after deletion (rolls shown: %s)", async (showEvents) => {
    mockDeleteScreen.showEvents = showEvents;
    await renderScreen(<DeleteAccountScreen />);
    expect(
      screen.getByText(
        "Reports about you or by you, and copies of reported photos, are kept for up to a year for safety and legal reasons, then removed.",
      ),
    ).toBeOnTheScreen();
  });

  test("says how many waiting photos won't be added", async () => {
    mockDeleteScreen.unsentCount = 3;
    await renderScreen(<DeleteAccountScreen />);
    expect(screen.getByText("3 photos are still waiting to be added, and won’t be.")).toBeOnTheScreen();
  });

  test("the leader waits while the account is being deleted", async () => {
    mockDeleteScreen.photos = "DELETE";
    mockDeleteScreen.isDeleting = true;
    await renderScreen(<DeleteAccountScreen />);
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /^Leave them/ })).toBeDisabled();
    const back = screen.getByRole("button", { name: "Back" });
    expect(back).toBeDisabled();
    await userEvent.setup().press(back);
    expect(mockDeleteScreen.onBack).not.toHaveBeenCalled();
  });

  test("centers wrapped footer notes under the delete button", async () => {
    await renderScreen(<DeleteAccountScreen />);
    expect(screen.getByText("Choose what happens to your photos first")).toHaveProp(
      "className",
      expect.stringContaining("text-center"),
    );

    mockDeleteScreen.photos = "KEEP";
    await renderScreen(<DeleteAccountScreen />);
    expect(screen.getByText("Can’t be undone · sign-in is removed too")).toHaveProp(
      "className",
      expect.stringContaining("text-center"),
    );
  });
});

test("14.12 Deleted goes back to the start", async () => {
  mockParams = {};
  await renderScreen(<AccountDeletedScreen />);
  expect(screen.getByRole("header", { name: "Your account\nis deleted." })).toBeOnTheScreen();
  expect(screen.queryByText(/Sign in with Apple/)).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back to the start" }));
  expect(mockReplace).toHaveBeenCalledWith("/login");
});

test("14.12 Deleted tells an Apple account where to remove Everglow from its Apple ID", async () => {
  mockParams = { apple: "1" };
  await renderScreen(<AccountDeletedScreen />);
  expect(
    screen.getByText(
      "Signed in with Apple? In Settings, open your Apple ID, then Sign in with Apple, and remove Everglow if it’s still there.",
    ),
  ).toBeOnTheScreen();
});

test("deleted confirmation scrolls its body above the pinned start button", async () => {
  mockParams = { apple: "1" };
  await renderScreen(<AccountDeletedScreen />);
  const scroll = screen.getByTestId("account-deleted-scroll");
  expect(scroll).toHaveProp("className", expect.stringContaining("flex-1"));
  expect(scroll).toHaveProp("contentContainerClassName", expect.stringContaining("flex-grow"));
  expect(scroll).toHaveProp("contentContainerClassName", expect.stringContaining("justify-center"));
  expect(screen.getByRole("button", { name: "Back to the start" })).toBeOnTheScreen();
});

describe("14.13 Suspended account", () => {
  test("says the account is suspended, once, without a reason or a promise of a review", async () => {
    await renderScreen(<AccountSuspendedScreen />);
    expect(screen.getByRole("header", { name: "Your account is\nsuspended." })).toBeOnTheScreen();
    expect(
      screen.getByText("You can’t join, add or change anything. You can still delete your account."),
    ).toBeOnTheScreen();
    expect(screen.getAllByText(/suspended/i)).toHaveLength(1);
    expect(screen.queryByText(/on hold|review/i)).not.toBeOnTheScreen();
    expect(screen.getByLabelText("Your profile: Ada, @ada")).toBeOnTheScreen();
  });

  test("says how many waiting photos signing out drops", async () => {
    mockUnsentCount = 1;
    await renderScreen(<AccountSuspendedScreen />);
    expect(screen.getByText("1 photo is still waiting to be added, and won’t be if you sign out.")).toBeOnTheScreen();
  });

  test("gives the address the terms promise, and starts an email to it", async () => {
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    await renderScreen(<AccountSuspendedScreen />);
    expect(screen.getByText("If you think we got it wrong, write to us.")).toBeOnTheScreen();
    await userEvent.setup().press(screen.getByRole("button", { name: "Email, safety@everglow.social" }));
    expect(openURL).toHaveBeenCalledWith("mailto:safety@everglow.social");
  });

  test("can still delete the account, or sign out", async () => {
    const user = userEvent.setup();
    await renderScreen(<AccountSuspendedScreen />);
    await user.press(screen.getByRole("button", { name: "Delete my account" }));
    expect(mockNavigate).toHaveBeenCalledWith("/delete-account");
    await user.press(screen.getByRole("button", { name: "Sign out" }));
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  test("waits while signing out", async () => {
    mockAuthLoading = true;
    await renderScreen(<AccountSuspendedScreen />);
    expect(screen.getByRole("button", { name: "Sign out" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeDisabled();
  });

  test("leaves space above the footer actions so scrolling copy does not touch Sign out", async () => {
    await renderScreen(<AccountSuspendedScreen />);
    const footer = screen.getByRole("button", { name: "Sign out" }).parent;
    expect(footer).toHaveProp("className", expect.stringMatching(/\bpt-3\b/));
  });
});
