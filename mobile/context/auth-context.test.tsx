/* eslint-disable no-restricted-syntax -- Native File APIs require constructable filesystem test doubles. */
import { onAccountCleared } from "@/lib/account-cleared";
import * as beforeSignOut from "@/lib/before-sign-out";
import { onBeforeSignOut } from "@/lib/before-sign-out";
import { createSignInCheckError, toApiError } from "@/lib/api/errors";
import { clearPendingInvite, savePendingInvite, takePendingInvite } from "@/lib/pending-invite";
import { renderWithI18n } from "@/testing/render";
import { I18nProvider } from "@/providers/i18n-provider";
import {
  dehydrate,
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
  skipToken,
  useQuery,
} from "@tanstack/react-query";
import { act, fireEvent, renderHook, screen, waitFor } from "@testing-library/react-native";
import { useEffect, type ReactNode } from "react";
import { Pressable, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, IDENTITY_WAIT_MS, PROFILE_RELOAD_INTERVAL_MS, useAuth } from "./auth-context";

const mockReplace = jest.fn();
const mockCanDismiss = jest.fn(() => false);
const mockDismissAll = jest.fn();
const mockGetUserProfile = jest.fn();
let mockUnauthorized: ((code?: string) => void) | null = null;
let mockSuspended: (() => void) | null = null;
const mockLogoutFromAuth0 = jest.fn();
const mockStoredIdentity = jest.fn();
const mockLogin = jest.fn();

jest.mock("expo-router", () => ({
  router: {
    replace: (href: unknown) => mockReplace(href),
    canDismiss: () => mockCanDismiss(),
    dismissAll: () => mockDismissAll(),
  },
  usePathname: () => "/events",
}));
jest.mock("@/lib/auth", () => ({ authService: { getUserProfile: () => mockGetUserProfile() } }));
jest.mock("@/lib/api/axios-instance", () => ({
  setUnauthorizedHandler: (handler: ((code?: string) => void) | null) => {
    mockUnauthorized = handler;
  },
  setSuspendedHandler: (handler: (() => void) | null) => {
    mockSuspended = handler;
  },
}));
const mockHasValidSession = jest.fn();
const mockReadSnapshot = jest.fn();
const mockSaveSnapshot = jest.fn();
const mockRemoveSnapshot = jest.fn();
const mockClearImages = jest.fn();
const mockClearShared = jest.fn();
const mockClearLocalCredentials = jest.fn(async () => undefined);
jest.mock("@/lib/session-cache", () => ({
  readSessionSnapshot: (options: unknown) => mockReadSnapshot(options),
  saveSessionSnapshot: (snapshot: unknown) => mockSaveSnapshot(snapshot),
  removeSessionSnapshot: () => mockRemoveSnapshot(),
}));
const mockFiles = new Map<string, string>();
jest.mock("expo-file-system", () => {
  class File {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    write(text: string) {
      mockFiles.set(this.uri, text);
    }
    textSync() {
      return mockFiles.get(this.uri)!;
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  }
  return { File, Paths: { document: "file://document" } };
});
jest.mock("@/lib/image-cache", () => ({ clearImageCaches: () => mockClearImages() }));
jest.mock("@/lib/shared-files", () => ({ clearSharedFiles: () => mockClearShared() }));
jest.mock("@/lib/auth0", () => ({
  isAuth0Configured: () => true,
  hasValidSession: () => mockHasValidSession(),
  getSignedInIdentity: () => mockStoredIdentity(),
  clearLocalCredentials: () => mockClearLocalCredentials(),
  isUserCancellation: (error: Error) => error.message === "Cancelled",
  loginWithUniversalLogin: (options: unknown) => mockLogin(options),
  logoutFromAuth0: () => mockLogoutFromAuth0(),
}));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
let queryClient: QueryClient;
const Providers = ({ children }: { children: ReactNode }) => (
  <SafeAreaProvider initialMetrics={initialMetrics}>
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  </SafeAreaProvider>
);
const SignOut = () => {
  const { logout } = useAuth();
  return (
    <Pressable accessibilityRole="button" onPress={() => void logout()}>
      <Text>Sign out</Text>
    </Pressable>
  );
};
const renderAuth = () =>
  renderHook(() => useAuth(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <Providers>
          <AuthProvider>{children}</AuthProvider>
        </Providers>
      </I18nProvider>
    ),
  });
const renderProvider = () =>
  renderWithI18n(
    <AuthProvider>
      <Text>App</Text>
      <SignOut />
    </AuthProvider>,
    { wrapper: Providers },
  );

const offline = () => toApiError({ request: {}, message: "Network Error" });
const broken = () => toApiError({ response: { status: 500 } });
const profile = { id: "u1", isOnboarded: true };
const ada = { sub: "auth0|ada", email: "ada@example.com", name: "Ada" };
const ben = { sub: "google-oauth2|ben", email: "ben@example.com", name: "Ben" };

beforeEach(() => {
  queryClient = new QueryClient();
  // Home's events opt in to being saved, as `useEventsQuery` does in the app.
  queryClient.setQueryDefaults(["events"], { meta: { persist: true } });
  mockFiles.clear();
  // Ada signed in last on this phone.
  mockFiles.set("file://document/sign-in.json", JSON.stringify({ signedInAs: ada.sub }));
  mockHasValidSession.mockReset().mockResolvedValue(true);
  mockReplace.mockReset();
  mockCanDismiss.mockReset().mockReturnValue(false);
  mockDismissAll.mockReset();
  mockGetUserProfile.mockReset();
  mockUnauthorized = null;
  mockSuspended = null;
  mockLogoutFromAuth0.mockReset().mockResolvedValue(undefined);
  clearPendingInvite();
  mockStoredIdentity.mockReset().mockResolvedValue(ada);
  mockLogin.mockReset().mockResolvedValue(ben);
  mockReadSnapshot.mockReset().mockReturnValue(null);
  mockSaveSnapshot.mockReset();
  mockRemoveSnapshot.mockReset();
  mockClearImages.mockReset();
  mockClearShared.mockReset();
  mockClearLocalCredentials.mockClear();
  onlineManager.setOnline(true);
});

afterAll(() => onlineManager.setOnline(true));

/** The app closed, and opened again. */
const restart = async (closed: { unmount: () => unknown }) => {
  await closed.unmount();
  queryClient.clear();
  return renderAuth();
};

/** What a launch with the network saved: the profile, and Home's events. */
const savedSession = () => {
  const source = new QueryClient();
  // Saved queries carry the opt-in they were saved under.
  source.setQueryDefaults(["events"], { meta: { persist: true } });
  source.setQueryData(["events"], [{ id: "event-1", title: "Sam & Jo’s wedding" }]);
  const queries = dehydrate(source);
  source.clear();
  return { savedAt: Date.now(), userId: "u1", identity: ada, profile, queries };
};

describe("opening the app offline", () => {
  test("with a saved session goes straight in with the saved profile and rolls, no can't connect", async () => {
    mockGetUserProfile.mockRejectedValue(offline());
    mockReadSnapshot.mockReturnValue(savedSession());
    onlineManager.setOnline(false);

    const { result } = await renderAuth();

    await waitFor(() => expect(result.current.user).toEqual(profile));
    expect(mockReadSnapshot).toHaveBeenCalledWith({ sub: "auth0|ada" });
    expect(result.current.identity).toEqual(ada);
    expect(queryClient.getQueryData(["events"])).toEqual([{ id: "event-1", title: "Sam & Jo’s wedding" }]);
    expect(screen.queryByRole("header", { name: "Can’t reach\nEverglow." })).not.toBeOnTheScreen();
  });

  test("when Auth0 can't say who it is offline, the saved identity stands in", async () => {
    mockGetUserProfile.mockRejectedValue(offline());
    mockStoredIdentity.mockResolvedValue(null);
    mockReadSnapshot.mockReturnValue(savedSession());
    onlineManager.setOnline(false);

    const { result } = await renderAuth();

    await waitFor(() => expect(result.current.identity).toEqual(ada));
    expect(mockReadSnapshot).toHaveBeenCalledWith({ sub: "auth0|ada" });
  });

  test("with no word on who is signed in, it waits instead of opening", async () => {
    mockFiles.clear();
    mockGetUserProfile.mockRejectedValue(offline());
    mockStoredIdentity.mockResolvedValue(undefined);
    mockReadSnapshot.mockReturnValue(savedSession());
    onlineManager.setOnline(false);

    const { result } = await renderAuth();

    expect(await screen.findByRole("button", { name: "Try again" })).toBeOnTheScreen();
    expect(result.current.user).toBeNull();
  });

  test("a launch where Auth0 said who it is lets the next one open without it", async () => {
    mockFiles.clear();
    mockGetUserProfile.mockResolvedValue(profile);
    const online = await renderAuth();
    await waitFor(() => expect(online.result.current.identity).toEqual(ada));

    mockGetUserProfile.mockRejectedValue(offline());
    mockStoredIdentity.mockResolvedValue(undefined);
    mockReadSnapshot.mockReturnValue(savedSession());
    onlineManager.setOnline(false);
    const { result } = await restart(online);

    await waitFor(() => expect(result.current.user).toEqual(profile));
  });

  test("doesn't save what it loaded from the phone again, as if it were new", async () => {
    mockGetUserProfile.mockRejectedValue(offline());
    mockReadSnapshot.mockReturnValue(savedSession());
    onlineManager.setOnline(false);

    const { result } = await renderAuth();
    await waitFor(() => expect(result.current.user).toEqual(profile));
    await act(() => new Promise((resolve) => setTimeout(resolve, 1200)));

    expect(mockSaveSnapshot).not.toHaveBeenCalled();
  });

  test("loads the profile again once the network is back, and moves a suspended account on", async () => {
    mockGetUserProfile.mockResolvedValue({ ...profile, suspendedAt: "2026-11-11" });
    mockReadSnapshot.mockReturnValue(savedSession());
    onlineManager.setOnline(false);

    const { result } = await renderAuth();
    await waitFor(() => expect(result.current.user).toEqual(profile));
    expect(mockGetUserProfile).not.toHaveBeenCalled();

    await act(async () => onlineManager.setOnline(true));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/account-suspended"));
    expect(result.current.isSuspended).toBe(true);
  });

  test("an error from the API on reconnect leaves the person where they are, and it is asked again", async () => {
    jest.useFakeTimers();
    try {
      mockGetUserProfile.mockRejectedValueOnce(broken()).mockResolvedValue(profile);
      mockReadSnapshot.mockReturnValue(savedSession());
      onlineManager.setOnline(false);
      const { result } = await renderAuth();
      await waitFor(() => expect(result.current.user).toEqual(profile));

      await act(async () => onlineManager.setOnline(true));
      await waitFor(() => expect(mockGetUserProfile).toHaveBeenCalledTimes(1));

      // Still signed in, still on Home, and nothing saved was thrown away.
      expect(result.current.user).toEqual(profile);
      expect(result.current.isAuthenticated).toBe(true);
      expect(mockReplace).not.toHaveBeenCalled();
      expect(mockRemoveSnapshot).not.toHaveBeenCalled();

      // The API is back without the phone's network changing: the next tick asks again.
      await act(async () => {
        jest.advanceTimersByTime(PROFILE_RELOAD_INTERVAL_MS);
      });
      await waitFor(() => expect(mockGetUserProfile).toHaveBeenCalledTimes(2));
    } finally {
      jest.useRealTimers();
    }
  });

  test("a saved session that can't be loaded is deleted, and the app offers to try again instead", async () => {
    mockGetUserProfile.mockRejectedValue(offline());
    mockReadSnapshot.mockReturnValue({ ...savedSession(), queries: { queries: [null], mutations: [] } });

    await renderProvider();

    expect(await screen.findByRole("button", { name: "Try again" })).toBeOnTheScreen();
    expect(mockRemoveSnapshot).toHaveBeenCalled();
  });

  test("a profile that arrives after signing out doesn't sign the person back in", async () => {
    let answer: (value: unknown) => void = () => undefined;
    mockGetUserProfile.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    mockReadSnapshot.mockReturnValue(savedSession());
    onlineManager.setOnline(false);
    const { result } = await renderAuth();
    await waitFor(() => expect(result.current.user).toEqual(profile));
    await act(async () => onlineManager.setOnline(true));
    await waitFor(() => expect(mockGetUserProfile).toHaveBeenCalledTimes(1));

    await act(() => result.current.logout());
    await act(async () => answer(profile));

    expect(result.current.user).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
  });

  test("back online, an unchanged profile stays where it is and is saved again", async () => {
    mockGetUserProfile.mockResolvedValue(profile);
    mockReadSnapshot.mockReturnValue(savedSession());
    onlineManager.setOnline(false);

    const { result } = await renderAuth();
    await waitFor(() => expect(result.current.user).toEqual(profile));
    await act(async () => onlineManager.setOnline(true));

    await waitFor(() => expect(mockGetUserProfile).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockSaveSnapshot).toHaveBeenCalled(), { timeout: 3000 });
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

describe("opening the app from the saved session", () => {
  const never = () => new Promise<never>(() => undefined);
  const savedEvents = [{ id: "event-1", title: "Sam & Jo’s wedding" }];
  // Everything put on screen, however briefly.
  const shown: string[] = [];
  const SavedEvents = () => {
    const { user } = useAuth();
    const events = useQuery<{ title: string }[]>({ queryKey: ["events"], queryFn: skipToken });
    const texts = [user ? `Signed in as ${user.id}` : "Nobody", ...(events.data ?? []).map(({ title }) => title)];
    useEffect(() => void shown.push(...texts));
    return texts.map((text) => <Text key={text}>{text}</Text>);
  };
  const launch = async () => {
    shown.length = 0;
    await renderWithI18n(
      <AuthProvider>
        <SavedEvents />
      </AuthProvider>,
      { wrapper: Providers },
    );
  };

  beforeEach(() => mockReadSnapshot.mockReturnValue(savedSession()));

  test("shows last time's events and profile before Everglow has answered anything", async () => {
    mockGetUserProfile.mockImplementation(never);

    await launch();

    expect(await screen.findByText("Signed in as u1")).toBeOnTheScreen();
    expect(screen.getByText("Sam & Jo’s wedding")).toBeOnTheScreen();
    // Asked behind the screen, so a change of standing still arrives.
    expect(mockGetUserProfile).toHaveBeenCalledTimes(1);
  });

  test("a profile that changed meanwhile replaces the saved one without moving the person", async () => {
    mockGetUserProfile.mockResolvedValue({ ...profile, username: "ada" });
    const { result } = await renderAuth();

    await waitFor(() => expect(result.current.user).toEqual({ ...profile, username: "ada" }));
    expect(queryClient.getQueryData(["events"])).toEqual(savedEvents);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test("a token that takes long to renew doesn't hold the saved events back", async () => {
    jest.useFakeTimers();
    try {
      mockStoredIdentity.mockImplementation(never);
      mockGetUserProfile.mockImplementation(never);
      await launch();
      await act(async () => jest.advanceTimersByTimeAsync(IDENTITY_WAIT_MS - 100));
      expect(screen.queryByText("Signed in as u1")).not.toBeOnTheScreen();

      await act(async () => jest.advanceTimersByTimeAsync(100));
      expect(screen.getByText("Signed in as u1")).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  test("with nobody signed in, what is saved never shows and is deleted", async () => {
    mockHasValidSession.mockResolvedValue(false);
    await launch();

    expect(await screen.findByText("Nobody")).toBeOnTheScreen();
    expect(shown).not.toContain("Sam & Jo’s wedding");
    expect(mockRemoveSnapshot).toHaveBeenCalled();
  });

  test("someone else signed in never sees it", async () => {
    mockStoredIdentity.mockResolvedValue(ben);
    mockGetUserProfile.mockResolvedValue({ id: "u2", isOnboarded: true });
    await launch();

    expect(await screen.findByText("Signed in as u2")).toBeOnTheScreen();
    expect(shown).not.toContain("Sam & Jo’s wedding");
    expect(shown).not.toContain("Signed in as u1");
  });

  test("a saved session that names nobody waits for Everglow instead of opening", async () => {
    mockReadSnapshot.mockReturnValue({ ...savedSession(), identity: null });
    mockGetUserProfile.mockResolvedValue({ id: "u2", isOnboarded: true });
    await launch();

    expect(await screen.findByText("Signed in as u2")).toBeOnTheScreen();
    expect(shown).not.toContain("Sam & Jo’s wedding");
  });

  test.each([
    ["Auth0 says so once the token is renewed", "identity"],
    ["only the profile tells", "profile"],
  ])("opened before the token renewed, someone else's session goes as soon as %s", async (_, from) => {
    jest.useFakeTimers();
    const reasons: string[] = [];
    const stop = onAccountCleared((reason) => reasons.push(reason));
    try {
      let renewed: (value: unknown) => void = () => undefined;
      mockStoredIdentity.mockImplementation(() => new Promise((resolve) => (renewed = resolve)));
      mockGetUserProfile.mockResolvedValue({ id: "u2", isOnboarded: true });
      await launch();
      await act(async () => jest.advanceTimersByTimeAsync(IDENTITY_WAIT_MS));
      expect(screen.getByText("Signed in as u1")).toBeOnTheScreen();

      mockReadSnapshot.mockReturnValue(null);
      mockStoredIdentity.mockResolvedValue(from === "identity" ? ben : null);
      await act(async () => renewed(from === "identity" ? ben : null));

      expect(screen.getByText("Signed in as u2")).toBeOnTheScreen();
      expect(screen.queryByText("Sam & Jo’s wedding")).not.toBeOnTheScreen();
      expect(mockRemoveSnapshot).toHaveBeenCalled();
      expect(mockClearImages).toHaveBeenCalled();
      expect(mockClearShared).toHaveBeenCalled();
      expect(mockReplace).toHaveBeenCalledWith("/events");
      // Somebody is signed in: their session is not over.
      expect(reasons).toEqual(["sessionLeft"]);
    } finally {
      stop();
      jest.useRealTimers();
    }
  });

  test.each([
    ["can't be reached", offline],
    ["answers with a 500", broken],
  ])("someone else's session goes even when Everglow %s, and the app offers to try again", async (_, failure) => {
    jest.useFakeTimers();
    try {
      let renewed: (value: unknown) => void = () => undefined;
      mockStoredIdentity.mockImplementation(() => new Promise((resolve) => (renewed = resolve)));
      mockGetUserProfile.mockRejectedValue(failure());
      await launch();
      await act(async () => jest.advanceTimersByTimeAsync(IDENTITY_WAIT_MS));

      mockReadSnapshot.mockReturnValue(null);
      mockStoredIdentity.mockResolvedValue(ben);
      await act(async () => renewed(ben));

      expect(screen.queryByText("Sam & Jo’s wedding")).not.toBeOnTheScreen();
      expect(screen.getByRole("button", { name: "Try again" })).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  test("a session Auth0 refuses to renew doesn't open: Everglow is asked first", async () => {
    mockStoredIdentity.mockResolvedValue(null);
    mockGetUserProfile.mockImplementation(async () => {
      mockUnauthorized?.();
      return null;
    });
    await launch();

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: "/login", params: { signedOut: "1" } }));
    expect(shown).not.toContain("Sam & Jo’s wedding");
  });

  test.each([
    ["refused", undefined, { pathname: "/login", params: { signedOut: "1" } }],
    ["of an account being deleted", "ACCOUNT_DELETION_IN_PROGRESS", { pathname: "/login", params: { deleting: "1" } }],
    ["of a deleted account", "ACCOUNT_DELETED", "/account-deleted"],
  ])("a session %s ends where it always did, and nothing saved stays", async (_, code, route) => {
    mockGetUserProfile.mockImplementation(async () => {
      mockUnauthorized?.(code);
      return null;
    });
    await launch();

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(route));
    expect(await screen.findByText("Nobody")).toBeOnTheScreen();
    expect(screen.queryByText("Sam & Jo’s wedding")).not.toBeOnTheScreen();
    expect(mockRemoveSnapshot).toHaveBeenCalled();
  });

  test("an account suspended meanwhile moves to its own screen, once", async () => {
    mockGetUserProfile.mockImplementation(async () => {
      // Home's own requests are refused at the same time.
      mockSuspended?.();
      return { ...profile, suspendedAt: "2026-12-01" };
    });
    const { result } = await renderAuth();

    await waitFor(() => expect(result.current.isSuspended).toBe(true));
    await act(async () => undefined);
    expect(mockReplace.mock.calls).toEqual([["/account-suspended"]]);
  });

  test.each([
    ["suspended", { suspendedAt: "2026-11-11" }],
    ["still onboarding", { isOnboarded: false }],
  ])("a saved account that was %s waits for Everglow, since that may have changed", async (_, standing) => {
    mockReadSnapshot.mockReturnValue({ ...savedSession(), profile: { ...profile, ...standing } });
    let answer: (value: unknown) => void = () => undefined;
    mockGetUserProfile.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await launch();
    await waitFor(() => expect(mockGetUserProfile).toHaveBeenCalled());
    expect(shown).toEqual([]);

    await act(async () => answer(profile));
    expect(screen.getByText("Signed in as u1")).toBeOnTheScreen();
  });

  test("out of reach, with the phone online, signs nobody out", async () => {
    mockGetUserProfile.mockRejectedValue(offline());
    await launch();

    expect(await screen.findByText("Signed in as u1")).toBeOnTheScreen();
    await act(async () => undefined);
    expect(screen.getByText("Sam & Jo’s wedding")).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockRemoveSnapshot).not.toHaveBeenCalled();
    expect(mockClearLocalCredentials).not.toHaveBeenCalled();
  });
});

test("with nobody signed in, a session left on the phone is deleted at launch", async () => {
  mockHasValidSession.mockResolvedValue(false);
  await renderProvider();
  await screen.findByText("App");

  expect(mockRemoveSnapshot).toHaveBeenCalled();
  expect(mockGetUserProfile).not.toHaveBeenCalled();
  // The clean-up it leaves for later must not land in the next test.
  await waitFor(() => expect(mockClearImages).toHaveBeenCalled());
});

test("with nobody signed in, the launch forgets who signed in last, and keeps the wish for the login page", async () => {
  const note = () => mockFiles.get("file://document/sign-in.json");
  mockHasValidSession.mockResolvedValue(false);

  const first = await renderAuth();
  await waitFor(() => expect(first.result.current.isLoading).toBe(false));
  expect(note()).toBeUndefined();

  mockFiles.set("file://document/sign-in.json", JSON.stringify({ showLoginPage: true }));
  const second = await restart(first);
  await waitFor(() => expect(second.result.current.isLoading).toBe(false));
  expect(note()).toBe(JSON.stringify({ showLoginPage: true }));
  // Runs a moment after each launch, and must not reach into the next test.
  await waitFor(() => expect(mockClearImages).toHaveBeenCalledTimes(2));
});

test("with nobody signed in, cached pictures and shared files are deleted at launch, without the launch waiting", async () => {
  mockHasValidSession.mockResolvedValue(false);
  jest.useFakeTimers();
  try {
    const { result } = await renderAuth();
    expect(result.current.isLoading).toBe(false);
    // The app is open, and nothing has run yet.
    expect(mockClearImages).not.toHaveBeenCalled();
    expect(mockClearShared).not.toHaveBeenCalled();

    await act(async () => jest.advanceTimersByTime(1));
    expect(mockClearImages).toHaveBeenCalledTimes(1);
    expect(mockClearShared).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test("with someone signed in, the launch keeps the cached pictures and shared files", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  await renderProvider();
  await screen.findByText("App");
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));

  expect(mockClearImages).not.toHaveBeenCalled();
  expect(mockClearShared).not.toHaveBeenCalled();
});

test("a profile loaded from the API is saved with the rolls for the next launch", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  await renderProvider();
  await screen.findByText("App");
  // Nothing is written for the profile alone: the events are what Home opens from.
  await act(() => queryClient.fetchQuery({ queryKey: ["events"], queryFn: async () => [{ id: "event-1" }] }));

  await waitFor(() => expect(mockSaveSnapshot).toHaveBeenCalled(), { timeout: 3000 });
  expect(mockSaveSnapshot.mock.calls[0][0]).toMatchObject({ userId: "u1", identity: ada, profile });
});

test("signing out deletes the saved session and every cached image", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  await renderProvider();
  await screen.findByText("App");

  fireEvent.press(screen.getByRole("button", { name: "Sign out" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/login"));
  expect(mockRemoveSnapshot).toHaveBeenCalled();
  expect(mockClearImages).toHaveBeenCalled();
  expect(mockClearShared).toHaveBeenCalled();
});

test("an expired session deletes the saved session and every cached image too", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  await renderProvider();
  await screen.findByText("App");

  await act(async () => mockUnauthorized?.());

  await waitFor(() => expect(mockRemoveSnapshot).toHaveBeenCalled());
  expect(mockClearImages).toHaveBeenCalled();
  expect(mockClearShared).toHaveBeenCalled();
});

test("opening the app offline with nothing saved keeps the session and offers to try again", async () => {
  mockGetUserProfile.mockRejectedValueOnce(offline()).mockResolvedValueOnce(profile);
  await renderProvider();

  expect(await screen.findByRole("header", { name: "Can’t reach\nEverglow." })).toBeOnTheScreen();
  expect(screen.getByText("App")).toBeOnTheScreen();

  fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events"));
  expect(screen.queryByText(/Can’t reach/)).not.toBeOnTheScreen();
});

test("a retry that is still offline stays on can't connect", async () => {
  mockGetUserProfile.mockRejectedValue(offline());
  await renderProvider();
  fireEvent.press(await screen.findByRole("button", { name: "Try again" }));
  await waitFor(() => expect(mockGetUserProfile).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("header", { name: "Can’t reach\nEverglow." })).toBeOnTheScreen();
  expect(mockReplace).not.toHaveBeenCalled();
});

test("a retry answered with an error says Everglow has a problem, and works once it doesn't", async () => {
  mockGetUserProfile.mockRejectedValueOnce(offline()).mockRejectedValueOnce(broken()).mockResolvedValueOnce(profile);
  await renderProvider();
  fireEvent.press(await screen.findByRole("button", { name: "Try again" }));
  await waitFor(() => expect(mockGetUserProfile).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled());
  expect(screen.getByRole("header", { name: "Everglow has\na problem." })).toBeOnTheScreen();
  expect(mockReplace).not.toHaveBeenCalled();

  fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events"));
  expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
});

describe("a login that can't be checked at launch", () => {
  const unchecked = () => createSignInCheckError(new Error("Auth0 is busy"));

  test("opens the saved session, like a launch offline", async () => {
    mockStoredIdentity.mockResolvedValue(undefined);
    mockGetUserProfile.mockRejectedValue(unchecked());
    mockReadSnapshot.mockReturnValue(savedSession());

    const { result } = await renderAuth();

    await waitFor(() => expect(result.current.user).toEqual(profile));
    expect(result.current.identity).toEqual(ada);
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockClearLocalCredentials).not.toHaveBeenCalled();
  });

  test("with nothing saved offers to try again, and goes on once Auth0 answers", async () => {
    mockGetUserProfile.mockRejectedValueOnce(unchecked()).mockResolvedValue(profile);
    await renderProvider();

    fireEvent.press(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events"));
    expect(mockClearLocalCredentials).not.toHaveBeenCalled();
  });

  test.each([
    ["a login that can't be checked", unchecked, "Sign in again", "sessionLeft"],
    ["a problem at Everglow", broken, "Use another account", "switchingAccount"],
  ])(
    "%s never leaves the person stuck: they can sign in, and unfinished uploads stay",
    async (_, failure, way, reason) => {
      const reasons: string[] = [];
      const stop = onAccountCleared((reason) => reasons.push(reason));
      try {
        mockGetUserProfile.mockRejectedValue(failure());
        await renderProvider();

        fireEvent.press(await screen.findByRole("button", { name: way }));

        await waitFor(() =>
          expect(mockReplace).toHaveBeenCalledWith({ pathname: "/login", params: { signedOut: "1" } }),
        );
        expect(mockClearLocalCredentials).toHaveBeenCalledTimes(1);
        expect(reasons).toEqual([reason]);
        expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
      } finally {
        stop();
      }
    },
  );

  test("a retry that nothing answers says that instead", async () => {
    mockGetUserProfile.mockRejectedValueOnce(unchecked()).mockRejectedValue(offline());
    await renderProvider();

    fireEvent.press(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Try again in a moment."));
    expect(screen.queryByRole("button", { name: "Sign in again" })).not.toBeOnTheScreen();
  });

  test("an identity that couldn't be read is asked for again once the profile has loaded", async () => {
    mockStoredIdentity.mockResolvedValueOnce(undefined).mockResolvedValue(ada);
    mockGetUserProfile.mockResolvedValue(profile);
    const { result } = await renderAuth();
    await waitFor(() => expect(result.current.identity).toEqual(ada));
  });
});

test("a retry whose session is refused goes to the welcome", async () => {
  mockGetUserProfile.mockRejectedValueOnce(offline()).mockImplementationOnce(async () => {
    mockUnauthorized?.();
    return null;
  });
  await renderProvider();
  fireEvent.press(await screen.findByRole("button", { name: "Try again" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: "/login", params: { signedOut: "1" } }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen());
});

test("a launch refused by the API goes to the welcome", async () => {
  // What the service gives for a refusal, such as a 403.
  mockGetUserProfile.mockResolvedValue(null);
  await renderProvider();
  expect(await screen.findByText("App")).toBeOnTheScreen();
  expect(screen.queryByText("Try again")).not.toBeOnTheScreen();
});

describe("a launch that Everglow answers with a 500", () => {
  test("with nothing saved says that Everglow has a problem, and keeps the sign-in", async () => {
    mockGetUserProfile.mockRejectedValue(broken());
    await renderProvider();

    expect(await screen.findByRole("header", { name: "Everglow has\na problem." })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(mockClearLocalCredentials).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test.each([
    ["a 429, with a login Auth0 refused", 429, null, ada],
    ["a 500, with a login Auth0 refused", 500, null, ada],
    ["a 408, with a login Auth0 refused", 408, null, ada],
    ["a 500, with a login Auth0 couldn't name", 500, undefined, null],
    ["a 500, with a saved session that names nobody", 500, ada, null],
  ])("%s, shows the page and not what is saved", async (_what, status, signedIn, savedFor) => {
    mockStoredIdentity.mockResolvedValue(signedIn);
    mockGetUserProfile.mockRejectedValue(toApiError({ response: { status } }));
    // On hold, so it never opens before Everglow was asked.
    const onHold = { ...profile, suspendedAt: "2026-10-01" };
    mockReadSnapshot.mockReturnValue({ ...savedSession(), identity: savedFor, profile: onHold });

    const { result } = await renderAuth();

    expect(await screen.findByRole("header", { name: "Everglow has\na problem." })).toBeOnTheScreen();
    expect(result.current.user).toBeNull();
    expect(queryClient.getQueryData(["events"])).toBeUndefined();
  });

  test("opens the account saved on the phone, also one that is on hold", async () => {
    const onHold = { ...profile, suspendedAt: "2026-10-01" };
    mockGetUserProfile.mockRejectedValue(broken());
    mockReadSnapshot.mockReturnValue({ ...savedSession(), profile: onHold });

    const { result } = await renderAuth();

    await waitFor(() => expect(result.current.user).toEqual(onHold));
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
  });
});

describe("the can't connect page goes on by itself", () => {
  const reconnect = () => {
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
  };
  const comeToFront = () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  };
  afterEach(() => focusManager.setFocused(undefined));

  test.each([
    ["the phone reconnects", reconnect],
    ["the app comes to the front", comeToFront],
  ])("when %s", async (_what, comeBack) => {
    mockGetUserProfile.mockRejectedValueOnce(offline()).mockResolvedValue(profile);
    await renderProvider();
    await screen.findByRole("button", { name: "Try again" });

    await act(async () => comeBack());

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events"));
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
  });

  test("one question at a time, none while offline, and again after the next failure", async () => {
    mockGetUserProfile.mockRejectedValueOnce(offline());
    await renderProvider();
    await screen.findByRole("button", { name: "Try again" });

    await act(async () => onlineManager.setOnline(false));
    await act(async () => comeToFront());
    expect(mockGetUserProfile).toHaveBeenCalledTimes(1);

    let fail!: (error: Error) => void;
    mockGetUserProfile.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    await act(async () => onlineManager.setOnline(true));
    await act(async () => comeToFront());
    await act(async () => reconnect());
    expect(mockGetUserProfile).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Try again" })).toBeBusy();

    // What came back meanwhile is asked about once, when this one has ended.
    mockGetUserProfile.mockRejectedValueOnce(broken());
    await act(async () => fail(offline()));
    expect(await screen.findByRole("header", { name: "Everglow has\na problem." })).toBeOnTheScreen();
    expect(mockGetUserProfile).toHaveBeenCalledTimes(3);
    mockGetUserProfile.mockResolvedValue(profile);
    await act(async () => comeToFront());
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events"));
    expect(mockGetUserProfile).toHaveBeenCalledTimes(4);
  });

  test("a reconnect during a try that then times out is followed by one more try", async () => {
    let timeOut!: (error: Error) => void;
    mockGetUserProfile
      .mockRejectedValueOnce(offline())
      .mockReturnValueOnce(new Promise((_, reject) => (timeOut = reject)))
      .mockResolvedValue(profile);
    await renderProvider();
    await fireEvent.press(await screen.findByRole("button", { name: "Try again" }));

    await act(async () => reconnect());
    expect(mockGetUserProfile).toHaveBeenCalledTimes(2);
    await act(async () => timeOut(offline()));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events"));
    expect(mockGetUserProfile).toHaveBeenCalledTimes(3);
  });

  test("a try that ends without the network waits for it to come back", async () => {
    let fail!: (error: Error) => void;
    mockGetUserProfile
      .mockRejectedValueOnce(offline())
      .mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
      .mockResolvedValue(profile);
    await renderProvider();
    await fireEvent.press(await screen.findByRole("button", { name: "Try again" }));

    await act(async () => reconnect());
    await act(async () => onlineManager.setOnline(false));
    await act(async () => fail(offline()));
    expect(mockGetUserProfile).toHaveBeenCalledTimes(2);

    await act(async () => onlineManager.setOnline(true));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events"));
    expect(mockGetUserProfile).toHaveBeenCalledTimes(3);
  });
});

test("a 401 sends the person to the welcome with the signed-out slip", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  await renderProvider();
  await screen.findByText("App");
  await act(async () => mockUnauthorized?.());
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: "/login", params: { signedOut: "1" } }));
});

test("signing out drops everything cached for the account", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  await renderProvider();
  await screen.findByText("App");
  queryClient.setQueryData(["blocks"], [{ userId: "u2" }]);

  fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/login"));
  expect(queryClient.getQueryData(["blocks"])).toBeUndefined();
});

test("a 401 drops everything cached for the account", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  await renderProvider();
  await screen.findByText("App");
  queryClient.setQueryData(["blocks"], [{ userId: "u2" }]);

  await act(async () => mockUnauthorized?.());
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: "/login", params: { signedOut: "1" } }));
  expect(queryClient.getQueryData(["blocks"])).toBeUndefined();
});

test("a 401 clears the account but tells local stores the session expired, so they keep its data", async () => {
  const reasons: string[] = [];
  const stop = onAccountCleared((reason) => reasons.push(reason));
  try {
    mockGetUserProfile.mockResolvedValue(profile);
    await renderProvider();
    await screen.findByText("App");
    await act(async () => mockUnauthorized?.());
    await waitFor(() => expect(reasons).toEqual(["sessionExpired"]));
  } finally {
    stop();
  }
});

test("two requests refused at once end the session as one does", async () => {
  const reasons: string[] = [];
  const stop = onAccountCleared((reason) => reasons.push(reason));
  try {
    mockGetUserProfile.mockResolvedValue(profile);
    await renderProvider();
    await screen.findByText("App");
    await act(async () => {
      mockUnauthorized?.();
      mockUnauthorized?.();
    });
    const welcome = [{ pathname: "/login", params: { signedOut: "1" } }];
    await waitFor(() => expect(mockReplace.mock.calls).toEqual([welcome, welcome]));
    expect(reasons).toEqual(["sessionExpired", "sessionExpired"]);
  } finally {
    stop();
  }
});

test("an account being deleted is cleared for good, and the welcome says it is being deleted", async () => {
  const reasons: string[] = [];
  const stop = onAccountCleared((reason) => reasons.push(reason));
  try {
    mockGetUserProfile.mockResolvedValue(profile);
    await renderProvider();
    await screen.findByText("App");
    await act(async () => mockUnauthorized?.("ACCOUNT_DELETION_IN_PROGRESS"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: "/login", params: { deleting: "1" } }));
    // Nothing the account picked stays on the phone, unlike an expired session.
    expect(reasons).toEqual(["signedOut"]);
  } finally {
    stop();
  }
});

test("an account deleted elsewhere is cleared for good and lands on Deleted", async () => {
  const reasons: string[] = [];
  const stop = onAccountCleared((reason) => reasons.push(reason));
  try {
    mockGetUserProfile.mockResolvedValue(profile);
    await renderProvider();
    await screen.findByText("App");
    await act(async () => mockUnauthorized?.("ACCOUNT_DELETED"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/account-deleted"));
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(reasons).toEqual(["signedOut"]);
  } finally {
    stop();
  }
});

test("a deliberate sign-out clears the account for good", async () => {
  const reasons: string[] = [];
  const stop = onAccountCleared((reason) => reasons.push(reason));
  try {
    mockGetUserProfile.mockResolvedValue(profile);
    await renderProvider();
    await screen.findByText("App");
    fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(reasons).toEqual(["signedOut"]));
  } finally {
    stop();
  }
});

test("a login page that fails says so in our words, and the next try signs in", async () => {
  mockHasValidSession.mockResolvedValue(false);
  mockGetUserProfile.mockResolvedValue(profile);
  mockLogin.mockRejectedValueOnce(new Error("Auth0 is busy"));
  const log = jest.spyOn(console, "error").mockImplementation(() => undefined);
  const { result } = await renderAuth();

  let failure: unknown;
  await act(() => result.current.login().catch((error: unknown) => (failure = error)));
  expect(failure).toEqual(new Error("Something went wrong. Try again."));
  expect(log).toHaveBeenCalledWith("Sign-in error:", "Auth0 is busy");
  log.mockRestore();
  expect(result.current.isLoading).toBe(false);

  await act(() => result.current.login());
  expect(result.current.identity).toEqual(ben);
  expect(mockReplace).toHaveBeenLastCalledWith("/events");
});

test("closing the login page says nothing, without a network too", async () => {
  mockHasValidSession.mockResolvedValue(false);
  const log = jest.spyOn(console, "error").mockImplementation(() => undefined);
  const { result } = await renderAuth();
  for (const online of [true, false]) {
    onlineManager.setOnline(online);
    mockLogin.mockRejectedValueOnce(new Error("Cancelled"));
    await act(() => result.current.login());
    expect(result.current.error).toBeNull();
  }
  expect(log).not.toHaveBeenCalled();
  log.mockRestore();
});

test("a login that can't be used right after signing in offers to try again, and goes on", async () => {
  await renderSignedOut();
  mockGetUserProfile
    .mockRejectedValueOnce(createSignInCheckError(new Error("Auth0 is busy")))
    .mockResolvedValue(profile);

  fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
  fireEvent.press(await screen.findByRole("button", { name: "Try again" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events"));
  expect(mockLogin).toHaveBeenCalledTimes(1);
  expect(mockClearLocalCredentials).not.toHaveBeenCalled();
});

test("a sign-in that Everglow then answers with a 500 is kept, and goes on once it works", async () => {
  await renderSignedOut();
  mockGetUserProfile.mockRejectedValueOnce(broken()).mockResolvedValue(profile);

  fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("header", { name: "Everglow has\na problem." })).toBeOnTheScreen();
  fireEvent.press(screen.getByRole("button", { name: "Try again" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events"));
  expect(mockLogin).toHaveBeenCalledTimes(1);
});

describe("the launch after a sign-in whose profile didn't load", () => {
  test.each([
    ["Auth0 takes long to answer", () => new Promise(() => undefined)],
    ["Auth0 can't say who it is", async () => undefined],
  ])("opens only what was saved for the person who signed in, when %s", async (_, identity) => {
    mockHasValidSession.mockResolvedValue(false);
    mockGetUserProfile.mockRejectedValue(offline());
    mockReadSnapshot.mockReturnValue(savedSession());
    const signedOut = await renderAuth();
    await act(() => signedOut.result.current.login());

    jest.useFakeTimers();
    try {
      mockHasValidSession.mockResolvedValue(true);
      mockStoredIdentity.mockImplementation(identity);
      const { result } = await restart(signedOut);
      await act(async () => jest.advanceTimersByTimeAsync(IDENTITY_WAIT_MS));

      expect(result.current?.user ?? null).toBeNull();
      expect(queryClient.getQueryData(["events"])).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("the sign-in after the can't connect page", () => {
  const leaveBy = async (failure: Error, way: string) => {
    mockGetUserProfile.mockRejectedValue(failure);
    const rendered = await renderAuth();
    await fireEvent.press(await screen.findByRole("button", { name: way }));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: "/login", params: { signedOut: "1" } }));
    mockGetUserProfile.mockResolvedValue(profile);
    return rendered;
  };
  const asked = () => mockLogin.mock.calls.map(([options]) => options.freshLogin);

  test.each([["Cancelled"], ["Failed"]])(
    "Use another account shows the login page until someone has signed in, also after one that ends as %s",
    async (how) => {
      const { result } = await leaveBy(broken(), "Use another account");
      mockLogin.mockRejectedValueOnce(new Error(how));

      await act(() => result.current.login().catch(() => undefined));
      await act(() => result.current.login());

      expect(asked()).toEqual([true, true]);
    },
  );

  test.each([
    ["Signing in", "login"],
    ["Signing up", "signup"],
  ] as const)("%s shows the login page also after a restart, until someone has signed in", async (_, way) => {
    const left = await leaveBy(broken(), "Use another account");
    mockHasValidSession.mockResolvedValue(false);
    const reopened = await restart(left);
    mockLogin.mockRejectedValueOnce(new Error("Cancelled"));
    await act(() => reopened.result.current[way]());
    await act(() => reopened.result.current[way]());
    await act(() => reopened.result.current.logout());

    const later = await restart(reopened);
    await act(() => later.result.current.login());

    expect(asked()).toEqual([true, true, false]);
  });

  test("once someone has signed in, the sign-in after that is like any other", async () => {
    const { result } = await leaveBy(broken(), "Use another account");
    await act(() => result.current.login());
    await act(() => result.current.logout());
    await act(() => result.current.login());
    expect(asked()).toEqual([true, false]);
  });

  test("Use another account shows it to someone who signs up too", async () => {
    const { result } = await leaveBy(broken(), "Use another account");
    await act(() => result.current.signup());
    expect(mockLogin).toHaveBeenCalledWith({ signup: true, freshLogin: true });
  });

  test("Sign in again is a sign-in like any other", async () => {
    const { result } = await leaveBy(createSignInCheckError(new Error("Auth0 is busy")), "Sign in again");
    await act(() => result.current.login());
    expect(asked()).toEqual([false]);
  });
});

test("signing in says so when Everglow refuses", async () => {
  mockHasValidSession.mockResolvedValue(false);
  const { result } = await renderAuth();
  // What the service gives for a refused request, such as a 403.
  mockGetUserProfile.mockResolvedValue(null);

  let failure: unknown;
  await act(() => result.current.login().catch((error: unknown) => (failure = error)));

  expect(failure).toEqual(new Error("Something went wrong. Try again."));
  expect(result.current.isAuthenticated).toBe(false);
});

test.each([
  ["whose account is being deleted", "ACCOUNT_DELETION_IN_PROGRESS", { pathname: "/login", params: { deleting: "1" } }],
  ["whose account was deleted", "ACCOUNT_DELETED", "/account-deleted"],
  ["whose session is refused", undefined, { pathname: "/login", params: { signedOut: "1" } }],
])("signing in as someone %s leaves the message to the screen it opens", async (_, code, route) => {
  mockHasValidSession.mockResolvedValue(false);
  const { result } = await renderAuth();
  mockGetUserProfile.mockImplementation(async () => {
    mockUnauthorized?.(code);
    return null;
  });

  await act(() => result.current.login());

  expect(result.current.error).toBeNull();
  expect(mockReplace.mock.calls).toEqual([[route]]);
});

test("a suspended account is routed to its own screen once it loads", async () => {
  mockGetUserProfile.mockRejectedValueOnce(offline()).mockResolvedValueOnce({ ...profile, suspendedAt: "2026-10-01" });
  await renderProvider();

  fireEvent.press(await screen.findByRole("button", { name: "Try again" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/account-suspended"));
});

const SignOutProbe = () => {
  const { logout, isAuthenticated } = useAuth();
  return isAuthenticated ? <Text onPress={() => void logout("/account-deleted")}>Deleted</Text> : null;
};
const renderSignOutProbe = () =>
  renderWithI18n(
    <AuthProvider>
      <SignOutProbe />
    </AuthProvider>,
    { wrapper: Providers },
  );

test("signing out after deleting the account lands on Deleted, not the welcome", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  await renderSignOutProbe();
  fireEvent.press(await screen.findByText("Deleted"));

  await waitFor(() => expect(mockReplace).toHaveBeenLastCalledWith("/account-deleted"));
});

test("a deleted account's 401s during and after the sign-out leave Deleted on screen", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  let finishSignOut!: () => void;
  mockLogoutFromAuth0.mockReturnValue(new Promise<void>((resolve) => (finishSignOut = resolve)));
  const { result } = await renderAuth();
  await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

  let signingOut!: Promise<void>;
  await act(async () => {
    signingOut = result.current.logout("/account-deleted");
  });
  // A refetch while Auth0 clears the session, and one that lands after it.
  await act(async () => mockUnauthorized?.());
  await act(async () => {
    finishSignOut();
    await signingOut;
  });
  await act(async () => mockUnauthorized?.());

  expect(mockReplace).toHaveBeenCalledTimes(1);
  expect(mockReplace).toHaveBeenLastCalledWith("/account-deleted");
});

test("a delete refused because the account is already gone lands on Deleted, not the signed-out welcome", async () => {
  const reasons: string[] = [];
  const stop = onAccountCleared((reason) => reasons.push(reason));
  try {
    mockGetUserProfile.mockResolvedValue(profile);
    const { result } = await renderAuth();
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    // The 401 reaches the auth context first; the delete screen signs out
    // while the credentials are still being cleared.
    let finishClearing!: () => void;
    mockClearLocalCredentials.mockReturnValueOnce(
      new Promise<undefined>((resolve) => (finishClearing = () => resolve(undefined))),
    );
    await act(async () => mockUnauthorized?.("ACCOUNT_DELETED"));
    await act(async () => result.current.logout("/account-deleted", "accountDeleted"));
    await act(async () => finishClearing());

    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith("/account-deleted");
    expect(reasons).toEqual(["signedOut"]);
  } finally {
    stop();
  }
});

const SuspendedProbe = () => <Text>{useAuth().isSuspended ? "On hold" : "App"}</Text>;

test("a request refused with ACCOUNT_SUSPENDED mid-session reloads the account once and opens 14.13", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  await renderWithI18n(
    <AuthProvider>
      <SuspendedProbe />
    </AuthProvider>,
    { wrapper: Providers },
  );
  await screen.findByText("App");
  const calls = mockGetUserProfile.mock.calls.length;
  mockGetUserProfile.mockResolvedValue({ ...profile, suspendedAt: "2026-10-01" });

  await act(async () => {
    mockSuspended?.();
    mockSuspended?.();
  });
  expect(await screen.findByText("On hold")).toBeOnTheScreen();
  expect(mockReplace).toHaveBeenCalledWith("/account-suspended");
  expect(mockGetUserProfile).toHaveBeenCalledTimes(calls + 1);

  // Already suspended: the screen's own refused requests don't loop.
  await act(async () => mockSuspended?.());
  expect(mockGetUserProfile).toHaveBeenCalledTimes(calls + 1);
  expect(mockReplace).toHaveBeenCalledTimes(1);
});

describe("a suspended account that is restored", () => {
  const suspended = { ...profile, suspendedAt: "2026-10-01" };
  const comeBack = () =>
    act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
  const reconnect = async () => {
    await act(async () => onlineManager.setOnline(false));
    await act(async () => onlineManager.setOnline(true));
  };
  afterEach(() => focusManager.setFocused(undefined));

  test.each([
    ["coming back to the app", comeBack],
    ["reconnecting", reconnect],
  ])("opens Home on %s", async (_name, returning) => {
    mockGetUserProfile.mockResolvedValue(suspended);
    const { result } = await renderAuth();
    await waitFor(() => expect(result.current.isSuspended).toBe(true));
    mockGetUserProfile.mockClear().mockResolvedValue(profile);

    await returning();

    await waitFor(() => expect(mockReplace.mock.calls).toEqual([["/events"]]));
    expect(result.current.isSuspended).toBe(false);
    await returning();
    expect(mockGetUserProfile).toHaveBeenCalledTimes(1);
  });

  test("stays while the account is still suspended or the answer doesn't come, with one question per return", async () => {
    mockGetUserProfile.mockResolvedValue(suspended);
    const { result } = await renderAuth();
    await waitFor(() => expect(result.current.isSuspended).toBe(true));
    const shown = result.current.user;

    mockGetUserProfile
      .mockClear()
      .mockResolvedValueOnce(suspended)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(offline());
    for (let times = 1; times <= 3; times++) {
      await comeBack();
      expect(mockGetUserProfile).toHaveBeenCalledTimes(times);
    }

    expect(result.current.user).toBe(shown);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test("opened from the phone while offline, it opens Home once the API says so", async () => {
    mockGetUserProfile.mockRejectedValueOnce(offline()).mockResolvedValue(profile);
    mockReadSnapshot.mockReturnValue({ ...savedSession(), profile: suspended });
    onlineManager.setOnline(false);
    const { result } = await renderAuth();
    await waitFor(() => expect(result.current.isSuspended).toBe(true));

    await act(async () => onlineManager.setOnline(true));

    await waitFor(() => expect(mockReplace.mock.calls).toEqual([["/events"]]));
    expect(result.current.isSuspended).toBe(false);
  });
});

const SignIn = () => {
  const { login } = useAuth();
  return (
    <Pressable accessibilityRole="button" onPress={() => void login()}>
      <Text>Sign in</Text>
    </Pressable>
  );
};

const renderSignedOut = async () => {
  mockGetUserProfile.mockResolvedValueOnce(null);
  await renderWithI18n(
    <AuthProvider>
      <SignIn />
    </AuthProvider>,
    { wrapper: Providers },
  );
  await screen.findByText("Sign in");
};

test("signing in opens the envelope that was waiting (06.3)", async () => {
  await renderSignedOut();
  savePendingInvite("k8Qm2");
  mockGetUserProfile.mockResolvedValue(profile);

  fireEvent.press(screen.getByRole("button", { name: "Sign in" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/join/k8Qm2"));
  expect(takePendingInvite()).toBeNull();
});

test("signing in before onboarding keeps the invite waiting for the end of it", async () => {
  await renderSignedOut();
  savePendingInvite("k8Qm2");
  mockGetUserProfile.mockResolvedValue({ ...profile, isOnboarded: false });

  fireEvent.press(screen.getByRole("button", { name: "Sign in" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/onboarding"));
  expect(takePendingInvite()).toBe("k8Qm2");
});

test("signing out forgets a waiting invite, so the next account doesn't open it", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  await renderProvider();
  await screen.findByText("App");
  savePendingInvite("k8Qm2");

  fireEvent.press(screen.getByRole("button", { name: "Sign out" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/login"));
  expect(takePendingInvite()).toBeNull();
});

test("signing in from an invite leaves no welcome under what opens next", async () => {
  await renderSignedOut();
  savePendingInvite("k8Qm2");
  mockCanDismiss.mockReturnValue(true);
  mockGetUserProfile.mockResolvedValue(profile);

  fireEvent.press(screen.getByRole("button", { name: "Sign in" }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/join/k8Qm2"));
  expect(mockDismissAll.mock.invocationCallOrder[0]).toBeLessThan(mockReplace.mock.invocationCallOrder.at(-1) ?? 0);
});

test("opening the app with a session knows who is signed in", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  const { result } = await renderAuth();

  await waitFor(() => expect(result.current.identity).toEqual(ada));
});

test("a profile reload that answers after signing out never shows, not even to the next account", async () => {
  mockGetUserProfile.mockResolvedValueOnce(profile);
  const { result } = await renderAuth();
  await waitFor(() => expect(result.current.user).toEqual(profile));
  let answer: (late: typeof profile) => void = () => {};
  mockGetUserProfile.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const reload = result.current.refreshProfile();

  await act(async () => result.current.logout());
  mockGetUserProfile.mockResolvedValue({ ...profile, id: "u2" });
  await act(async () => result.current.login());
  await act(async () => {
    answer(profile);
    await reload;
  });

  expect(result.current.user).toEqual({ ...profile, id: "u2" });
});

test("a profile reload that Everglow answers with an error keeps the person signed in", async () => {
  mockGetUserProfile.mockResolvedValueOnce(profile).mockResolvedValue(null);
  const { result } = await renderAuth();
  await waitFor(() => expect(result.current.user).toEqual(profile));

  await act(async () => {
    await result.current.refreshProfile();
  });

  expect(result.current.user).toEqual(profile);
});

test("signing in as someone else never leaves the first person's profile behind", async () => {
  mockGetUserProfile.mockResolvedValueOnce(profile).mockResolvedValue(null);
  const { result } = await renderAuth();
  await waitFor(() => expect(result.current.user).toEqual(profile));

  await act(async () => result.current.login().catch(() => undefined));

  expect(result.current.user).toBeNull();
});

test("signing out forgets who was signed in, and the next sign-in is someone else", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  const { result } = await renderAuth();
  await waitFor(() => expect(result.current.identity).toEqual(ada));

  await act(async () => result.current.logout());
  expect(result.current.identity).toBeNull();

  await act(async () => result.current.login());
  expect(result.current.identity).toEqual(ben);
});

test("an update to the profile shows for the person signed in", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  const { result } = await renderAuth();
  await waitFor(() => expect(result.current.user).toEqual(profile));
  const renamed = { ...result.current.user!, email: "ada@new.example" };

  await act(async () => result.current.updateUser(renamed));

  expect(result.current.user).toEqual(renamed);
});

test("a profile update that arrives after signing out never shows, not even to the next account", async () => {
  mockGetUserProfile.mockResolvedValueOnce(profile).mockResolvedValue({ ...profile, id: "u2" });
  const { result } = await renderAuth();
  await waitFor(() => expect(result.current.user).toEqual(profile));
  const late = { ...result.current.user! };

  await act(async () => result.current.logout());
  await act(async () => result.current.updateUser(late));
  expect(result.current.user).toBeNull();

  await act(async () => result.current.login());
  await act(async () => result.current.updateUser(late));
  expect(result.current.user).toEqual({ ...profile, id: "u2" });
});

test("signing out runs the before-sign-out work while the session still works", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  const order: string[] = [];
  const unsubscribe = onBeforeSignOut(({ reason }) => {
    order.push(`before:${reason}`);
    return Promise.resolve();
  });
  mockLogoutFromAuth0.mockImplementation(() => {
    order.push("auth0");
    return Promise.resolve();
  });
  const { result } = await renderAuth();
  await waitFor(() => expect(result.current.identity).toEqual(ada));

  await act(async () => result.current.logout());
  await act(async () => result.current.logout("/account-deleted", "accountDeleted"));
  unsubscribe();

  expect(order).toEqual(["before:signedOut", "auth0", "before:accountDeleted", "auth0"]);
});

test("a before-sign-out handler that throws at once still lets Auth0 sign out", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  const unsubscribe = onBeforeSignOut(() => {
    throw new Error("not async");
  });
  const { result } = await renderAuth();
  await waitFor(() => expect(result.current.identity).toEqual(ada));

  await act(async () => result.current.logout());
  unsubscribe();

  expect(mockLogoutFromAuth0).toHaveBeenCalledTimes(1);
  expect(result.current.identity).toBeNull();
});

test("Auth0 signs out even when the before-sign-out work itself fails", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  const run = jest.spyOn(beforeSignOut, "runBeforeSignOut").mockRejectedValueOnce(new Error("broken"));
  const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
  const { result } = await renderAuth();
  await waitFor(() => expect(result.current.identity).toEqual(ada));

  await act(async () => result.current.logout());
  run.mockRestore();
  error.mockRestore();

  expect(mockLogoutFromAuth0).toHaveBeenCalledTimes(1);
  expect(mockReplace).toHaveBeenLastCalledWith("/login");
});

test("a 401 forgets who was signed in", async () => {
  mockGetUserProfile.mockResolvedValue(profile);
  const { result } = await renderAuth();
  await waitFor(() => expect(result.current.identity).toEqual(ada));

  await act(async () => mockUnauthorized?.());
  await waitFor(() => expect(result.current.identity).toBeNull());
});
