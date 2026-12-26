import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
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
const mockBottomSheet = jest.fn(
  ({ visible, children }: { visible: boolean; onClosed?: () => void; children: React.ReactNode }) =>
    visible ? children : null,
);
// The sheet's own animation is tested with it; here only what it holds matters.
jest.mock("@/components/ui/bottom-sheet/bottom-sheet", () => ({
  BottomSheet: (props: { visible: boolean; onClosed?: () => void; children: React.ReactNode }) =>
    mockBottomSheet(props),
}));
jest.mock("../lib/push", () => ({ readPushPermission: jest.fn() }));
jest.mock("../lib/notification-permission", () => ({ requestNotificationPermission: jest.fn() }));

const readPermission = jest.mocked(readPushPermission);
const requestPermission = jest.mocked(requestNotificationPermission);
const NOT_NOW = "file://documents/notes-not-now.json";
const EDGE = "You’re in the event · 25th";

beforeEach(() => {
  mockFiles.clear();
  jest.clearAllMocks();
  readPermission.mockResolvedValue("undetermined");
  requestPermission.mockResolvedValue(true);
});

const renderAsk = (props: Partial<React.ComponentProps<typeof NotesAsk>> = {}) =>
  renderWithI18n(<NotesAsk justJoined edge={EDGE} {...props} />);

const question = () => screen.queryByText("Want a reminder before photos are removed?");

/** Finish the sheet's exit animation / native modal dismiss. */
const finishClose = async () => {
  const onClosed = mockBottomSheet.mock.calls.at(-1)?.[0]?.onClosed;
  await act(async () => {
    onClosed?.();
  });
};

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

  it("keeps its edge once the roll's arrival note has gone", async () => {
    const { rerender } = await renderAsk();
    await waitFor(() => expect(question()).toBeTruthy());

    await rerender(<NotesAsk justJoined={false} edge={null} />);

    expect(question()).toBeTruthy();
    expect(screen.getByText(EDGE)).toBeTruthy();
  });

  it("turns notes on with the system prompt after the sheet has closed", async () => {
    const onVisibleChange = jest.fn();
    await renderAsk({ onVisibleChange });
    await waitFor(() => expect(question()).toBeTruthy());

    await fireEvent.press(screen.getByText("Turn on notifications"));

    expect(question()).toBeNull();
    expect(onVisibleChange).toHaveBeenLastCalledWith(false);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(mockFiles.has(NOT_NOW)).toBe(false);

    await finishClose();
    await waitFor(() => expect(requestPermission).toHaveBeenCalledTimes(1));

    await finishClose();
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it("never asks again once the system has, even when it still could", async () => {
    requestPermission.mockResolvedValue(false);
    const { unmount } = await renderAsk();
    await waitFor(() => expect(question()).toBeTruthy());
    await fireEvent.press(screen.getByText("Turn on notifications"));
    await waitFor(() => expect(question()).toBeNull());
    await finishClose();
    await waitFor(() => expect(requestPermission).toHaveBeenCalledTimes(1));
    await unmount();
    readPermission.mockClear();

    await renderAsk();

    await Promise.resolve();
    expect(readPermission).not.toHaveBeenCalled();
    expect(question()).toBeNull();
  });

  it("closes when the system prompt can't be shown", async () => {
    requestPermission.mockRejectedValue(new Error("unavailable"));
    await renderAsk();
    await waitFor(() => expect(question()).toBeTruthy());

    await fireEvent.press(screen.getByText("Turn on notifications"));

    await waitFor(() => expect(question()).toBeNull());
    await finishClose();
    await waitFor(() => expect(requestPermission).toHaveBeenCalledTimes(1));
  });

  it("waits to open while suppressed and opens once unsuppressed", async () => {
    const onVisibleChange = jest.fn();
    const { rerender } = await renderAsk({ suppressed: true, onVisibleChange });

    await settle();
    expect(question()).toBeNull();
    expect(onVisibleChange).not.toHaveBeenCalled();

    await rerender(<NotesAsk justJoined={false} edge={null} suppressed={false} onVisibleChange={onVisibleChange} />);

    await waitFor(() => expect(question()).toBeTruthy());
    expect(screen.getByText(EDGE)).toBeTruthy();
    expect(onVisibleChange).toHaveBeenLastCalledWith(true);
  });

  it("hides while suppressed without triggering the system prompt, then reopens", async () => {
    const onVisibleChange = jest.fn();
    const { rerender } = await renderAsk({ onVisibleChange });
    await waitFor(() => expect(question()).toBeTruthy());

    await rerender(<NotesAsk justJoined edge={EDGE} suppressed onVisibleChange={onVisibleChange} />);

    expect(question()).toBeNull();
    expect(onVisibleChange).toHaveBeenLastCalledWith(false);
    await finishClose();
    expect(requestPermission).not.toHaveBeenCalled();

    await rerender(<NotesAsk justJoined edge={EDGE} suppressed={false} onVisibleChange={onVisibleChange} />);

    expect(question()).toBeTruthy();
    expect(onVisibleChange).toHaveBeenLastCalledWith(true);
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
    ["the person didn't just join", false, "undetermined"],
    ["the system already asked and was refused", true, "denied"],
    ["notifications are already allowed", true, "granted"],
  ] as const)("does not ask when %s", async (_label, justJoined, permission) => {
    readPermission.mockResolvedValue(permission);

    await renderAsk({ justJoined });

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
