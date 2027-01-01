import { render } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { runAccountCleared } from "@/lib/account-cleared";
import { runBeforeSignOut } from "@/lib/before-sign-out";
import { forgetThisDevice, resetDeviceRegistration, unregisterThisDevice } from "../lib/device-registration";
import { forgetTaps } from "../lib/notification-taps";
import { useOpenEventReload } from "../hooks/use-open-event-reload";
import { NotificationsProvider } from "./notifications-provider";

const ROLL = "11111111-1111-4111-8111-111111111111";
const OTHER_ROLL = "22222222-2222-4222-8222-222222222222";
let mockPathname = "/events";

jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  dismissAllNotificationsAsync: jest.fn(() => Promise.resolve()),
}));
let mockUser: { id: string } | null = null;
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: mockUser }) }));
/** The app's documents, which stay when the app is closed. */
const mockFiles = new Map<string, string>();
jest.mock("expo-file-system", () => ({
  Paths: { document: "file://documents" },
  File: jest.fn((directory: string, name: string) => {
    const uri = `${directory}/${name}`;
    return {
      exists: mockFiles.has(uri),
      textSync: () => mockFiles.get(uri),
      write: (text: string) => mockFiles.set(uri, text),
      delete: () => mockFiles.delete(uri),
    };
  }),
}));
jest.mock("expo-router", () => ({ usePathname: () => mockPathname }));
jest.mock("../hooks/use-push-registration", () => ({ usePushRegistration: jest.fn() }));
jest.mock("../hooks/use-open-event-reload", () => ({ useOpenEventReload: jest.fn() }));
jest.mock("../hooks/use-notification-taps", () => ({ useNotificationTaps: jest.fn() }));
jest.mock("../lib/device-registration", () => ({
  unregisterThisDevice: jest.fn(() => Promise.resolve()),
  resetDeviceRegistration: jest.fn(),
  forgetThisDevice: jest.fn(),
}));
jest.mock("../lib/notification-taps", () => ({ forgetTaps: jest.fn() }));

const setHandler = jest.mocked(Notifications.setNotificationHandler);

const arriving = (url: string) =>
  ({ request: { identifier: "system-1", content: { data: { url, notificationId: "n1" } } } }) as never;

/** Others added photos: a kind the app has no rule for, so its link decides. */
const newPhotos = {
  request: {
    identifier: "system-1",
    content: { data: { url: `/events/${ROLL}`, type: "PHOTOS_ADDED", notificationId: "n1" } },
  },
} as never;

const handler = () => {
  const current = setHandler.mock.calls.at(-1)?.[0];
  if (!current) throw new Error("No notification handler");
  return current;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockPathname = "/events";
  mockUser = null;
  mockFiles.clear();
});

test("signing out unregisters this phone, but not after the account was deleted", async () => {
  const { unmount } = await render(<NotificationsProvider />);

  await runBeforeSignOut({ reason: "accountDeleted" });
  expect(unregisterThisDevice).not.toHaveBeenCalled();
  expect(forgetThisDevice).toHaveBeenCalledTimes(1);

  await runBeforeSignOut({ reason: "signedOut" });
  expect(unregisterThisDevice).toHaveBeenCalledTimes(1);
  await unmount();
});

test("a cleared account takes its registration and unopened taps with it", async () => {
  const { unmount } = await render(<NotificationsProvider />);

  runAccountCleared("sessionExpired");

  expect(resetDeviceRegistration).toHaveBeenCalledWith("sessionExpired");
  expect(forgetTaps).toHaveBeenCalledTimes(1);
  await unmount();
});

test.each(["signedOut", "switchingAccount"] as const)(
  "%s takes the account's messages out of the phone's list, an expired session doesn't",
  async (reason) => {
    const { unmount } = await render(<NotificationsProvider />);

    runAccountCleared("sessionExpired");
    expect(Notifications.dismissAllNotificationsAsync).not.toHaveBeenCalled();

    runAccountCleared(reason);
    expect(Notifications.dismissAllNotificationsAsync).toHaveBeenCalledTimes(1);
    await unmount();
  },
);

describe("after an expired session", () => {
  const signIn = async (id: string) => {
    mockUser = { id };
    return render(<NotificationsProvider />);
  };
  /** Ada's session ends on its own, and the app is closed before anyone signs in again. */
  const adasSessionExpires = async () => {
    const { rerender, unmount } = await signIn("ada");
    runAccountCleared("sessionExpired");
    mockUser = null;
    await rerender(<NotificationsProvider />);
    await unmount();
  };

  test.each([
    ["someone else signs in: the messages go", "ben", 1],
    ["the same person comes back: the messages stay", "ada", 0],
  ])("%s", async (_, next, cleared) => {
    await adasSessionExpires();

    const { unmount } = await signIn(next);
    expect(Notifications.dismissAllNotificationsAsync).toHaveBeenCalledTimes(cleared);
    await unmount();

    // Only once: what they get themselves stays at the next launch.
    const again = await signIn(next);
    expect(Notifications.dismissAllNotificationsAsync).toHaveBeenCalledTimes(cleared);
    await again.unmount();
  });

  test("someone else signs in without the app being closed", async () => {
    const { rerender, unmount } = await signIn("ada");
    mockUser = { id: "ben" };
    await rerender(<NotificationsProvider />);
    expect(Notifications.dismissAllNotificationsAsync).toHaveBeenCalledTimes(1);
    await unmount();
  });
});

test("signing out forgets whose messages they were", async () => {
  mockUser = { id: "ada" };
  const { unmount } = await render(<NotificationsProvider />);
  expect(mockFiles.size).toBe(1);

  runAccountCleared("signedOut");
  expect(mockFiles.size).toBe(0);
  await unmount();
});

test("the rest of the clean-up doesn't depend on that list", async () => {
  jest.mocked(Notifications.dismissAllNotificationsAsync).mockRejectedValueOnce(new Error("unavailable"));
  const { unmount } = await render(<NotificationsProvider />);

  expect(() => runAccountCleared("signedOut")).not.toThrow();

  expect(resetDeviceRegistration).toHaveBeenCalledWith("signedOut");
  expect(forgetTaps).toHaveBeenCalledTimes(1);
  await unmount();
});

test("the open event hears of a notification about it", async () => {
  const { unmount } = await render(<NotificationsProvider />);
  expect(useOpenEventReload).toHaveBeenCalled();
  await unmount();
});

test("unmounting undoes the wiring", async () => {
  const { unmount } = await render(<NotificationsProvider />);
  await unmount();

  await runBeforeSignOut({ reason: "signedOut" });
  runAccountCleared("signedOut");

  expect(unregisterThisDevice).not.toHaveBeenCalled();
  expect(resetDeviceRegistration).not.toHaveBeenCalled();
  expect(Notifications.dismissAllNotificationsAsync).not.toHaveBeenCalled();
  expect(setHandler).toHaveBeenLastCalledWith(null);
});

describe("in the foreground", () => {
  it("shows a quiet banner and keeps it in the list", async () => {
    const { unmount } = await render(<NotificationsProvider />);

    await expect(handler().handleNotification(arriving(`/events/${ROLL}`))).resolves.toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });
    await unmount();
  });

  it.each([`/events/${ROLL}`, `/events/${ROLL}/uploads`])("shows no banner about the roll open at %s", async (path) => {
    mockPathname = path;
    const { unmount } = await render(<NotificationsProvider />);

    await expect(handler().handleNotification(arriving(`/events/${ROLL}`))).resolves.toEqual(
      expect.objectContaining({ shouldShowBanner: false, shouldShowList: true }),
    );
    await unmount();
  });

  it("still shows one about another roll", async () => {
    mockPathname = `/events/${OTHER_ROLL}`;
    const { unmount } = await render(<NotificationsProvider />);

    await expect(handler().handleNotification(arriving(`/events/${ROLL}`))).resolves.toEqual(
      expect.objectContaining({ shouldShowBanner: true }),
    );
    await unmount();
  });

  it.each([
    ["shows no banner about new photos in the event that is open", `/events/${ROLL}`, false],
    ["shows one about new photos in another event", `/events/${OTHER_ROLL}`, true],
  ])("%s", async (_, path, shouldShowBanner) => {
    mockPathname = path;
    const { unmount } = await render(<NotificationsProvider />);

    await expect(handler().handleNotification(newPhotos)).resolves.toEqual(
      expect.objectContaining({ shouldShowBanner, shouldShowList: true }),
    );
    await unmount();
  });

  it("follows the screen as it changes", async () => {
    const { rerender, unmount } = await render(<NotificationsProvider />);
    mockPathname = `/events/${ROLL}`;
    await rerender(<NotificationsProvider />);

    await expect(handler().handleNotification(arriving(`/events/${ROLL}`))).resolves.toEqual(
      expect.objectContaining({ shouldShowBanner: false }),
    );
    await unmount();
  });
});
