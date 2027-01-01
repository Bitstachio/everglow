import type * as Notifications from "expo-notifications";

const mockFiles = new Map<string, string>();
let mockDiskWorks = true;
jest.mock("expo-file-system", () => ({
  Paths: { document: "documents" },
  File: jest.fn((...parts: string[]) => {
    if (!mockDiskWorks) throw new Error("no disk");
    const path = parts.join("/");
    return {
      exists: mockFiles.has(path),
      textSync: () => mockFiles.get(path),
      write: (text: string) => mockFiles.set(path, text),
      delete: () => mockFiles.delete(path),
    };
  }),
}));
jest.mock("expo-notifications", () => ({
  DEFAULT_ACTION_IDENTIFIER: "default",
  clearLastNotificationResponse: jest.fn(),
}));

const EVENT = "/events/11111111-1111-4111-8111-111111111111";
const tap = (notificationId: string) =>
  ({
    actionIdentifier: "default",
    notification: { request: { identifier: "system", content: { data: { url: EVENT, notificationId } } } },
  }) as unknown as Notifications.NotificationResponse;

/** The app as it starts: nothing in memory, only what is on disk. */
const start = () => {
  jest.resetModules();
  return jest.requireActual<typeof import("./notification-taps")>("./notification-taps");
};

beforeEach(() => {
  mockFiles.clear();
  mockDiskWorks = true;
});

test("a notification opened before Android closed the app doesn't open again", () => {
  expect(start().takeTap(tap("n1"))).toBe(EVENT);

  const { takeTap } = start();
  expect(takeTap(tap("n1"))).toBeNull();
  expect(takeTap(tap("n2"))).toBe(EVENT);
});

test("nor when others were tapped after it", () => {
  const { takeTap } = start();
  for (const id of ["n1", "n2", "n3"]) takeTap(tap(id));

  expect(start().takeTap(tap("n1"))).toBeNull();
});

test("keeps no more than the last 50", () => {
  const { takeTap } = start();
  for (let n = 1; n <= 60; n += 1) takeTap(tap(`n${n}`));

  expect((JSON.parse([...mockFiles.values()][0]!) as { ids: string[] }).ids).toHaveLength(50);
});

test("nothing of it stays when the account leaves this phone", () => {
  const { takeTap, forgetTaps } = start();
  takeTap(tap("n1"));
  forgetTaps();
  expect(mockFiles.size).toBe(0);
});

test.each(["unreadable", "{}", '{"ids":"n1"}'])("still opens a tap when the file is %s", (text) => {
  mockFiles.set("documents/notifications-opened.json", text);
  expect(start().takeTap(tap("n1"))).toBe(EVENT);
});

test("without a disk, a notification opens once until the app closes", () => {
  mockDiskWorks = false;
  const { takeTap } = start();
  expect(takeTap(tap("n1"))).toBe(EVENT);
  expect(takeTap(tap("n1"))).toBeNull();
});
