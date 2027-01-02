import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Platform } from "react-native";
import { renderWithI18n } from "@/testing/render";
import { requestNotificationPermission } from "../lib/notification-permission";
import { NOTES_OFFER_AGAIN_AFTER_MS } from "../lib/notes-offer";
import { readPushPermission } from "../lib/push";
import { NotesAsk } from "./notes-ask";

/** The app's documents folder: gone with the app, unlike the Keychain. */
const mockFiles = new Map<string, string>();

jest.mock("expo-file-system", () => ({
  Paths: { document: "file://documents" },
  File: jest.fn().mockImplementation((directory: string, name: string) => {
    const uri = `${directory}/${name}`;
    return {
      exists: mockFiles.has(uri),
      textSync: () => mockFiles.get(uri),
      write: (text: string) => mockFiles.set(uri, text),
    };
  }),
}));
// The sheet's own animation is tested with it; here only what it holds matters.
jest.mock("@/components/ui/bottom-sheet/bottom-sheet", () => ({
  BottomSheet: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? children : null),
}));
jest.mock("../lib/push", () => ({ readPushPermission: jest.fn() }));
jest.mock("../lib/notification-permission", () => ({ requestNotificationPermission: jest.fn() }));

const readPermission = jest.mocked(readPushPermission);
const requestPermission = jest.mocked(requestNotificationPermission);
const NOT_NOW = "file://documents/notes-not-now.json";
const EDGE = "You’re in the event";

beforeEach(() => {
  mockFiles.clear();
  jest.clearAllMocks();
  readPermission.mockResolvedValue("undetermined");
  requestPermission.mockResolvedValue(true);
});

const renderAsk = (props: Partial<React.ComponentProps<typeof NotesAsk>> = {}) =>
  renderWithI18n(<NotesAsk after="joined" edge={EDGE} {...props} />);

afterEach(() => jest.restoreAllMocks());

const question = () => screen.queryByText("Want a reminder before photos are removed?");

/** Let the permission check settle before looking for nothing. */
const settle = async () => {
  await waitFor(() => expect(readPermission.mock.results.every((result) => result.type === "return")).toBe(true));
  await Promise.resolve();
};

describe("NotesAsk (06.6)", () => {
  it("asks once someone has just joined, with the arrival note on its edge", async () => {
    const onVisibleChange = jest.fn();
    await renderAsk({ onVisibleChange });

    await waitFor(() => expect(question()).toBeTruthy());
    expect(screen.getByText(EDGE)).toBeTruthy();
    expect(screen.getByText("We also tell you when an event opens.")).toBeTruthy();
    expect(onVisibleChange).toHaveBeenLastCalledWith(true);
  });

  it("asks a host in a host's words, with nothing on its edge", async () => {
    await renderAsk({ after: "created", edge: undefined });

    await waitFor(() => expect(screen.getByText("Want to know when your event needs you?")).toBeTruthy());
    expect(screen.getByText("We tell you when something is reported, and before photos are removed.")).toBeTruthy();
    expect(question()).toBeNull();
    expect(screen.queryByText(EDGE)).toBeNull();

    await fireEvent.press(screen.getByText("Turn on notifications"));

    expect(requestPermission).toHaveBeenCalled();
  });

  it("doesn't ask a host who said Not now to joining", async () => {
    const { unmount } = await renderAsk();
    await waitFor(() => expect(question()).toBeTruthy());
    await fireEvent.press(screen.getByText("Not now"));
    await unmount();
    readPermission.mockClear();

    await renderAsk({ after: "created" });

    await Promise.resolve();
    expect(readPermission).not.toHaveBeenCalled();
    expect(screen.queryByText("Want to know when your event needs you?")).toBeNull();
  });

  it("keeps its edge once the roll's arrival note has gone", async () => {
    const { rerender } = await renderAsk();
    await waitFor(() => expect(question()).toBeTruthy());

    await rerender(<NotesAsk after={null} edge={null} />);

    expect(question()).toBeTruthy();
    expect(screen.getByText(EDGE)).toBeTruthy();
  });

  it("turns notes on with the system prompt, and closes", async () => {
    const onVisibleChange = jest.fn();
    await renderAsk({ onVisibleChange });
    await waitFor(() => expect(question()).toBeTruthy());

    await fireEvent.press(screen.getByText("Turn on notifications"));

    expect(requestPermission).toHaveBeenCalled();
    await waitFor(() => expect(question()).toBeNull());
    expect(onVisibleChange).toHaveBeenLastCalledWith(false);
    expect(mockFiles.has(NOT_NOW)).toBe(false);
  });

  it("never asks again on Android once the system has, even when it still could", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    requestPermission.mockResolvedValue(false);
    const { unmount } = await renderAsk();
    await waitFor(() => expect(question()).toBeTruthy());
    await fireEvent.press(screen.getByText("Turn on notifications"));
    await waitFor(() => expect(question()).toBeNull());
    await unmount();
    readPermission.mockClear();

    await renderAsk();

    await Promise.resolve();
    expect(readPermission).not.toHaveBeenCalled();
    expect(question()).toBeNull();
  });

  it.each([
    ["asks on an iPhone restored from one that had asked", "undetermined", true],
    ["doesn't ask on an iPhone that says it has asked", "denied", false],
  ] as const)("%s", async (_, permission, asks) => {
    mockFiles.set("file://documents/notes-asked.json", JSON.stringify({ asked: true }));
    readPermission.mockResolvedValue(permission);

    await renderAsk();
    await act(settle);

    expect(question() !== null).toBe(asks);
  });

  it("closes when the system prompt can't be shown", async () => {
    requestPermission.mockRejectedValue(new Error("unavailable"));
    await renderAsk();
    await waitFor(() => expect(question()).toBeTruthy());

    await fireEvent.press(screen.getByText("Turn on notifications"));

    await waitFor(() => expect(question()).toBeNull());
  });

  it("Not now closes it without the system prompt, and remembers when", async () => {
    await renderAsk();
    await waitFor(() => expect(question()).toBeTruthy());

    await fireEvent.press(screen.getByText("Not now"));

    expect(requestPermission).not.toHaveBeenCalled();
    expect(question()).toBeNull();
    expect(JSON.parse(mockFiles.get(NOT_NOW) ?? "{}").at).toEqual(expect.any(String));
  });

  it("doesn't ask on a join within 30 days of Not now", async () => {
    mockFiles.set(
      NOT_NOW,
      JSON.stringify({ at: new Date(Date.now() - NOTES_OFFER_AGAIN_AFTER_MS + 60_000).toISOString() }),
    );

    await renderAsk();

    await Promise.resolve();
    expect(readPermission).not.toHaveBeenCalled();
    expect(question()).toBeNull();
  });

  it("asks again on a join 30 days after Not now, while the system still hasn't asked", async () => {
    mockFiles.set(NOT_NOW, JSON.stringify({ at: new Date(Date.now() - NOTES_OFFER_AGAIN_AFTER_MS).toISOString() }));

    await renderAsk();

    await waitFor(() => expect(question()).toBeTruthy());
  });

  it("asks when what it remembered can't be read", async () => {
    mockFiles.set(NOT_NOW, "not json");

    await renderAsk();

    await waitFor(() => expect(question()).toBeTruthy());
  });

  it.each([
    ["the person didn't just join or create", null, "undetermined"],
    ["the system already asked and was refused", "joined", "denied"],
    ["notifications are already allowed", "joined", "granted"],
  ] as const)("does not ask when %s", async (_label, after, permission) => {
    readPermission.mockResolvedValue(permission);

    await renderAsk({ after });

    await settle();
    expect(question()).toBeNull();
  });

  it("does not ask when the permission can't be read", async () => {
    readPermission.mockRejectedValue(new Error("unavailable"));

    await renderAsk();

    await settle();
    expect(question()).toBeNull();
  });
});
