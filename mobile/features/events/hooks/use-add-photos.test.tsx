import { I18nProvider } from "@/providers/i18n-provider";
import { act, renderHook } from "@testing-library/react-native";
import { Platform } from "react-native";
import { useAddPhotos } from "./use-add-photos";

const mockPick = jest.fn();
const mockNote = jest.fn();
const mockForget = jest.fn();
jest.mock("@/lib/pick-from-photos", () => ({ pickFromPhotos: () => mockPick() }));
jest.mock("@/lib/keep-screen-on", () => ({ keepScreenOn: () => () => undefined }));
jest.mock("../lib/upload-queue", () => ({ getQueue: () => ({ items: [] }), isQueueOnline: () => true }));
jest.mock("../api/upload-event-photos", () => ({ MAX_PHOTO_SIZE_BYTES: 25_000_000 }));
jest.mock("../api/mutations", () => ({ useRefreshEventAfterUpload: () => jest.fn() }));
jest.mock("../lib/upload-queue-storage", () => ({
  noteOpenPick: (userId: string) => mockNote(userId),
  forgetOpenPick: (userId: string) => mockForget(userId),
}));

const renderAddPhotos = () =>
  renderHook(
    () =>
      useAddPhotos({
        eventId: "event-1",
        userId: "user-1",
        leftBytes: null,
        photos: [],
        showNotice: jest.fn(),
        onNoRoom: jest.fn(),
        onNeedsAttention: jest.fn(),
      }),
    { wrapper: I18nProvider },
  );

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

test.each([
  ["cancelled", () => Promise.resolve({ canceled: true, assets: null })],
  ["failed", () => Promise.reject(new Error("no picker"))],
])("on Android a pick is noted while the picker is open, and not after it was %s", async (_how, answer) => {
  jest.replaceProperty(Platform, "OS", "android");
  let close = () => {};
  mockPick.mockReturnValueOnce(new Promise<void>((resolve) => (close = resolve)).then(answer));
  const { result } = await renderAddPhotos();

  await act(async () => result.current.pick());
  expect(mockNote).toHaveBeenCalledWith("user-1");
  expect(mockForget).not.toHaveBeenCalled();

  await act(async () => close());
  expect(mockForget).toHaveBeenCalledWith("user-1");
});

test("the iPhone's picker is part of the app, so nothing is noted", async () => {
  mockPick.mockResolvedValueOnce({ canceled: true, assets: null });
  const { result } = await renderAddPhotos();
  await act(async () => result.current.pick());
  expect(mockNote).not.toHaveBeenCalled();
});
