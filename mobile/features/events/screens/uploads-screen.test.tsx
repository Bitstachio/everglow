import { renderWithI18n } from "@/testing/render";
import { screen, userEvent, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { UploadItem } from "../lib/upload-queue";
import UploadsScreen from "./uploads-screen";

let mockOffline = false;
let mockEnded = false;
const mockBack = jest.fn();
const mockCancelRest = jest.fn();
const mockRetry = jest.fn();
const mockRetryOne = jest.fn();
const mockRemove = jest.fn();
let mockEntries: (UploadItem & { progress?: number })[] = [];

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@react-native-community/netinfo", () => ({ addEventListener: () => () => undefined }));
jest.mock("../hooks/use-uploads-screen", () => ({
  useUploadsScreen: () => ({
    title: "Sam & Jo’s wedding",
    entries: mockEntries,
    summary: jest
      .requireActual<typeof import("../lib/upload-queue-view")>("../lib/upload-queue-view")
      .summarizeQueue({ items: mockEntries, running: false, closed: null }),
    offline: mockOffline,
    ended: mockEnded,
    onBack: mockBack,
    onCancelRest: mockCancelRest,
    onRetry: mockRetry,
    onRetryOne: mockRetryOne,
    onRemove: mockRemove,
  }),
}));

const MB = 1024 * 1024;

const entry = (name: string, status: UploadItem["status"], progress?: number): UploadItem & { progress?: number } => ({
  key: name,
  name,
  uri: `file://${name}.jpg`,
  contentType: "image/jpeg",
  sizeBytes: 3.4 * MB,
  status,
  progress,
});

const renderScreen = () =>
  renderWithI18n(<UploadsScreen />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 47, left: 0, right: 0, bottom: 34 },
        }}
      >
        {children}
      </SafeAreaProvider>
    ),
  });

/** The screen's title, under the top bar's. */
const title = () => screen.getAllByRole("header").at(-1);

beforeEach(() => {
  jest.clearAllMocks();
  mockEnded = false;
});

test.each([
  ["closed", false, "Didn’t upload · event closed"],
  ["ended", true, "Didn’t upload · event ended"],
])("a photo that was too late says that the event %s", async (_, ended, text) => {
  mockEnded = ended;
  mockEntries = [entry("IMG_2231", { kind: "failed", reason: "closed" })];
  await renderScreen();
  expect(screen.getByLabelText(`IMG_2231, ${text}`)).toBeOnTheScreen();
});

test("shows each file's progress, and can cancel the rest or go back", async () => {
  mockEntries = [
    entry("IMG_2231", { kind: "uploaded", photoId: "p1" }),
    entry("IMG_2234", { kind: "sending", bytesSent: 1.7 * MB }, 0.5),
    entry("IMG_2251", { kind: "waiting" }),
  ];
  await renderScreen();

  expect(title()).toHaveTextContent("2 uploading.");
  expect(screen.getByLabelText("IMG_2231, Uploaded")).toBeOnTheScreen();
  expect(screen.queryByText("IMG_2231")).not.toBeOnTheScreen();
  expect(screen.queryByText(/Uploaded ·/)).not.toBeOnTheScreen();
  expect(screen.getAllByTestId("upload-row-photo", { includeHiddenElements: true })[0]!.props.source).toEqual([
    { uri: "file://IMG_2231.jpg" },
  ]);
  expect(screen.getByRole("progressbar", { name: "IMG_2234, Uploading" })).toHaveAccessibilityValue({
    min: 0,
    max: 100,
    now: 50,
  });
  expect(screen.queryByText(/MB/)).not.toBeOnTheScreen();
  expect(screen.getByLabelText("IMG_2251, Waiting")).toBeOnTheScreen();

  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "Cancel the rest" }));
  expect(mockCancelRest).toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /Hide/ })).not.toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Back" }));
  expect(mockBack).toHaveBeenCalled();
});

test("says which can't be added and why, and removes them", async () => {
  mockEntries = [
    entry("IMG_2231", { kind: "waiting" }),
    entry("PANO_2251", { kind: "rejected", reason: "tooLarge" }),
    entry("IMG_2260.MOV", { kind: "rejected", reason: "video" }),
  ];
  await renderScreen();

  expect(title()).toHaveTextContent("1 uploading,\n2 need attention.");
  expect(screen.getByLabelText("PANO_2251, Too large · over 25 MB")).toBeOnTheScreen();

  await userEvent.setup().press(screen.getByRole("button", { name: "Remove IMG_2260.MOV from uploads" }));
  expect(mockRemove).toHaveBeenCalledWith("IMG_2260.MOV");
});

test("a photo the event refused for good says only that it can't be added, and can only be removed", async () => {
  mockEntries = [entry("IMG_2240", { kind: "failed", reason: "cantAdd" })];
  await renderScreen();

  expect(title()).toHaveTextContent("1 needs attention.");
  expect(screen.getByLabelText("IMG_2240, Can’t be added")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Retry IMG_2240" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Retry" })).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Remove IMG_2240 from uploads" }));
  expect(mockRemove).toHaveBeenCalledWith("IMG_2240");
});

test("a photo the event already has says so, as done, with nothing to retry or remove", async () => {
  mockEntries = [entry("IMG_2231", { kind: "inEvent", photoId: "p1" })];
  await renderScreen();

  expect(title()).toHaveTextContent("1 already in the event.");
  expect(screen.getByLabelText("IMG_2231, Already in the event")).toBeOnTheScreen();
  expect(screen.queryByText("No uploads.")).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Retry IMG_2231" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Retry" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Remove IMG_2231 from uploads" })).not.toBeOnTheScreen();
});

test("a photo the event already has counts as neither uploading nor needing attention", async () => {
  mockEntries = [
    entry("IMG_2231", { kind: "uploaded", photoId: "p1" }),
    entry("IMG_2232", { kind: "inEvent", photoId: "p0" }),
    entry("IMG_2234", { kind: "sending", bytesSent: 1.7 * MB }, 0.5),
  ];
  await renderScreen();

  expect(title()).toHaveTextContent("1 uploading.");
  expect(screen.getByLabelText("IMG_2232, Already in the event")).toBeOnTheScreen();
});

test("offers Retry for files that didn't take, not Cancel", async () => {
  mockEntries = [entry("IMG_2231", { kind: "failed", reason: "connection" })];
  await renderScreen();

  expect(title()).toHaveTextContent("1 needs attention.");
  expect(screen.getByLabelText("IMG_2231, Didn’t upload")).toBeOnTheScreen();
  expect(screen.queryByRole("progressbar")).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Cancel the rest" })).not.toBeOnTheScreen();
  const retry = screen.getByRole("button", { name: "Retry" });
  // The page's main button, across its whole width.
  expect(retry).toHaveProp("className", expect.stringMatching(/w-full.*bg-leader/));
  await userEvent.setup().press(retry);
  expect(mockRetry).toHaveBeenCalled();
});

test("an empty upload queue does not claim cancelled photos uploaded", async () => {
  mockEntries = [];
  await renderScreen();
  expect(title()).toHaveTextContent("No uploads.\nPhotos you add show here while they upload.");
});

test("each recoverable failure can be retried or removed independently", async () => {
  mockEntries = [
    entry("First", { kind: "failed", reason: "refused" }),
    entry("Second", { kind: "failed", reason: "interrupted" }),
  ];
  await renderScreen();
  const user = userEvent.setup();
  const retry = screen.getByRole("button", { name: "Retry First" });
  const remove = screen.getByRole("button", { name: "Remove Second from uploads" });
  // The two sit side by side: each is a full 44 for a finger.
  for (const action of [retry, remove]) expect(action).toHaveProp("className", expect.stringContaining("size-[44px]"));
  expect(within(retry).queryByText(/Retry/)).not.toBeOnTheScreen();
  expect(within(remove).queryByText(/Remove/)).not.toBeOnTheScreen();
  expect(within(retry).getByTestId("phosphor-ArrowClockwise", { includeHiddenElements: true })).toBeOnTheScreen();
  expect(within(remove).getByTestId("phosphor-Trash", { includeHiddenElements: true })).toBeOnTheScreen();
  await user.press(retry);
  expect(mockRetryOne).toHaveBeenCalledWith("First");
  expect(mockRetry).not.toHaveBeenCalled();
  await user.press(remove);
  expect(mockRemove).toHaveBeenCalledWith("Second");
});

test("completed rows use a thumbnail and Uploaded without a filename or frame number", async () => {
  mockEntries = [entry("IMG_2231", { kind: "uploaded", photoId: "p1" })];
  await renderScreen();
  expect(title()).toHaveTextContent("1 uploaded.");
  expect(screen.getByLabelText("IMG_2231, Uploaded")).toBeOnTheScreen();
  expect(screen.queryByText("IMG_2231")).not.toBeOnTheScreen();
  expect(screen.queryByText(/Uploaded ·/)).not.toBeOnTheScreen();
  expect(screen.getAllByTestId("upload-row-photo", { includeHiddenElements: true })[0]!.props.source).toEqual([
    { uri: "file://IMG_2231.jpg" },
  ]);
  expect(screen.queryByRole("button", { name: "Cancel the rest" })).not.toBeOnTheScreen();
  expect(screen.queryByText("No uploads.")).not.toBeOnTheScreen();
});

test.each(["noRoom", "closed"] as const)(
  "a %s failure keeps its reason and never calls the upload queue empty",
  async (reason) => {
    mockEntries = [entry("IMG_2231", { kind: "failed", reason })];
    await renderScreen();
    expect(screen.getByRole("button", { name: "Remove IMG_2231 from uploads" })).toBeOnTheScreen();
    expect(screen.queryByText("No uploads.")).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Remove IMG_2231 from uploads" })).toBeOnTheScreen();
  },
);

test("the header says the same two things while photos send next to ones with problems", async () => {
  mockEntries = [
    entry("IMG_2231", { kind: "sending", bytesSent: 1 * MB }, 0.3),
    entry("IMG_2232", { kind: "waiting" }),
    entry("IMG_2233", { kind: "waiting" }),
    entry("PANO_2251", { kind: "rejected", reason: "tooLarge" }),
    entry("IMG_2240", { kind: "failed", reason: "connection" }),
  ];
  await renderScreen();

  expect(title()).toHaveTextContent("3 uploading,\n2 need attention.");
  const cancel = screen.getByRole("button", { name: "Cancel the rest" });
  // Full strength: only the press wash dims it.
  expect(cancel.props.className).not.toMatch(/(^|\s)opacity-/);
});

test("a file that got no answer says offline only while the phone is", async () => {
  mockEntries = [entry("IMG_2231", { kind: "failed", reason: "connection" })];
  mockOffline = true;
  try {
    await renderScreen();
    expect(screen.getByLabelText("IMG_2231, Didn’t upload · offline")).toBeOnTheScreen();
  } finally {
    mockOffline = false;
  }
});
