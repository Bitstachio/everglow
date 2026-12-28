// Integration tests compose the real screen with its data hooks.
// eslint-disable-next-line no-restricted-imports
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { pressTwice } from "@/testing/press-twice";
import { renderWithI18n } from "@/testing/render";
import { act, fireEvent, screen, userEvent, waitFor } from "@testing-library/react-native";
// Observe the native alert boundary without replacing screen hooks.
// eslint-disable-next-line no-restricted-imports
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import BlockedPeopleScreen from "./blocked-people-screen";
import { runAccountCleared } from "@/lib/account-cleared";
import { createApiError, createConnectionError } from "@/lib/api/errors";

const mockList = jest.fn();
const mockUnblock = jest.fn();
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  blocksControllerList: (...args: unknown[]) => mockList(...args),
  blocksControllerUnblock: (...args: unknown[]) => mockUnblock(...args),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: null, updateUser: jest.fn() }) }));
jest.mock("expo-router", () => ({ router: { back: jest.fn(), canGoBack: () => true, replace: jest.fn() } }));

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const blocks = [
  { userId: "u-leila", name: "Leila Haddad", username: "leila.h" },
  { userId: "u-gone", name: null, username: null },
];
const listed = (items: unknown[]) => Promise.resolve({ data: { data: { items }, meta: {} } });

const renderScreen = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  return renderWithI18n(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <QueryClientProvider client={client}>
        <BlockedPeopleScreen />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
};

/** Long enough for the next tap to be meant for the next person. */
const pause = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 600)));

beforeEach(() => {
  jest.clearAllMocks();
  mockList.mockImplementation(() => listed(blocks));
  mockUnblock.mockResolvedValue({});
});

afterEach(() => {
  jest.useRealTimers();
});

test("lists the people you blocked, with a stand-in for one with no profile", async () => {
  await renderScreen();

  expect(await screen.findByText("Leila Haddad")).toBeOnTheScreen();
  expect(screen.getByText("@leila.h")).toBeOnTheScreen();
  expect(screen.getByText("No profile")).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: "Blocked · 2" })).toBeOnTheScreen();
  expect(
    screen.getByText(/In an event one of you organizes, the organizer still sees the other’s\.$/),
  ).toBeOnTheScreen();
});

test("unblocking takes the row away at once and asks the API", async () => {
  await renderScreen();
  await screen.findByText("Leila Haddad");
  mockList.mockImplementation(() => listed(blocks.slice(1)));

  await userEvent.setup().press(screen.getByRole("button", { name: "Unblock Leila Haddad" }));

  expect(screen.queryByText("Leila Haddad")).not.toBeOnTheScreen();
  expect(mockUnblock).toHaveBeenCalledWith(expect.objectContaining({ path: { userId: "u-leila" } }));
  await waitFor(() => expect(screen.getByRole("header", { name: "Blocked · 1" })).toBeOnTheScreen());
});

test("a failed unblock puts the row back and says so", async () => {
  mockUnblock.mockRejectedValue(new Error("Offline"));
  await renderScreen();
  await screen.findByText("Leila Haddad");

  await userEvent.setup().press(screen.getByRole("button", { name: "Unblock Leila Haddad" }));

  await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn’t unblock", expect.any(String)));
  expect(await screen.findByText("Leila Haddad")).toBeOnTheScreen();
});

test("a failed unblock puts back only that row when another went through", async () => {
  const rejectLeila = Promise.withResolvers<never>();
  mockUnblock.mockImplementation(({ path }: { path: { userId: string } }) =>
    path.userId === "u-leila" ? rejectLeila.promise : Promise.resolve({}),
  );
  await renderScreen();
  await screen.findByText("Leila Haddad");
  mockList.mockImplementation(() => listed(blocks.slice(0, 1)));
  const user = userEvent.setup();

  await user.press(screen.getByRole("button", { name: "Unblock Leila Haddad" }));
  await pause();
  await user.press(screen.getByRole("button", { name: "Unblock No profile" }));
  rejectLeila.reject(new Error("Offline"));

  expect(await screen.findByText("Leila Haddad")).toBeOnTheScreen();
  expect(screen.queryByText("No profile")).not.toBeOnTheScreen();
  // One refetch, after both have settled.
  await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
});

test("a first unblock that fails after the second has started puts its row back and says so", async () => {
  const leila = Promise.withResolvers<never>();
  const gone = Promise.withResolvers<object>();
  mockUnblock.mockImplementation(({ path }: { path: { userId: string } }) =>
    path.userId === "u-leila" ? leila.promise : gone.promise,
  );
  await renderScreen();
  await screen.findByText("Leila Haddad");
  const user = userEvent.setup();

  await user.press(screen.getByRole("button", { name: "Unblock Leila Haddad" }));
  await pause();
  await user.press(screen.getByRole("button", { name: "Unblock No profile" }));
  expect(mockUnblock).toHaveBeenCalledTimes(2);
  leila.reject(new Error("Offline"));

  expect(await screen.findByText("Leila Haddad")).toBeOnTheScreen();
  await waitFor(() => expect(alert.mock.calls).toEqual([["Couldn’t unblock", expect.any(String)]]));
});

describe("after leaving the page before the answers", () => {
  /** Unblocks both people, leaves, and hands back what makes both fail. */
  const leaveWhileUnblocking = async () => {
    const answers = [Promise.withResolvers<never>(), Promise.withResolvers<never>()];
    for (const { promise } of answers) mockUnblock.mockReturnValueOnce(promise);
    const { unmount } = await renderScreen();
    await screen.findByText("Leila Haddad");
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Unblock Leila Haddad" }));
    await pause();
    await user.press(screen.getByRole("button", { name: "Unblock No profile" }));
    expect(mockUnblock).toHaveBeenCalledTimes(2);
    await unmount();
    return async () => {
      for (const { reject } of answers) await act(async () => reject(new Error("Offline")));
    };
  };

  test("one message is enough when both fail", async () => {
    const fail = await leaveWhileUnblocking();
    await fail();
    expect(alert.mock.calls).toEqual([["Couldn’t unblock", expect.any(String)]]);
  });

  test("nothing is said once they have signed out", async () => {
    const fail = await leaveWhileUnblocking();
    runAccountCleared("signedOut");
    await fail();
    expect(alert).not.toHaveBeenCalled();
  });
});

test("nobody blocked", async () => {
  mockList.mockImplementation(() => listed([]));
  await renderScreen();

  expect(await screen.findByText("You haven’t blocked anyone.")).toBeOnTheScreen();
});

test("a failed load says so in place and tries again", async () => {
  mockList.mockRejectedValueOnce(createApiError("Server error", { status: 500 }));
  await renderScreen();

  expect(await screen.findByText("Didn’t load")).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));

  expect(await screen.findByText("Leila Haddad")).toBeOnTheScreen();
});

test("offline, it says so", async () => {
  mockList.mockRejectedValueOnce(createConnectionError(new Error("Network request failed")));
  await renderScreen();

  expect(await screen.findByText("No connection")).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Check your Wi-Fi or mobile data, then try again.");
});

test("a second quick tap doesn't unblock the person who moves up", async () => {
  await renderScreen();
  const unblockLeila = await screen.findByRole("button", { name: "Unblock Leila Haddad" });
  mockList.mockImplementation(() => listed(blocks.slice(1)));
  // The time between the taps isn't real, so they are one double tap on a slow machine too.
  jest.useFakeTimers();
  await fireEvent.press(unblockLeila);
  await waitFor(() => expect(screen.queryByText("Leila Haddad")).not.toBeOnTheScreen());
  await fireEvent.press(screen.getByRole("button", { name: "Unblock No profile" }));

  expect(screen.getByText("No profile")).toBeOnTheScreen();
  expect(mockUnblock).toHaveBeenCalledTimes(1);
});

test("two quick taps unblock once", async () => {
  mockUnblock.mockReturnValue(new Promise(() => {}));
  await renderScreen();
  await pressTwice(await screen.findByRole("button", { name: "Unblock Leila Haddad" }));
  await waitFor(() => expect(mockUnblock).toHaveBeenCalled());
  expect(mockUnblock).toHaveBeenCalledTimes(1);
});
