import { Platform } from "react-native";
import { clearImageCaches, IMAGE_DISK_LIMIT_BYTES, IMAGE_MEMORY_LIMIT_BYTES, limitImageCaches } from "./image-cache";

const mockConfigure = jest.fn();
jest.mock("expo-image", () => ({ Image: { configureCache: (...args: unknown[]) => mockConfigure(...args) } }));

const mockRemoveRecord = jest.fn();
jest.mock("./cached-photos-file", () => ({ removeCachedPhotosFiles: () => mockRemoveRecord() }));

const system = Platform.OS;
afterEach(() => {
  Platform.OS = system;
  mockConfigure.mockReset();
});

test("an iPhone keeps a limited amount of pictures in memory and on its disk", () => {
  Platform.OS = "ios";
  limitImageCaches();
  expect(mockConfigure.mock.calls).toEqual([
    [{ maxMemoryCost: IMAGE_MEMORY_LIMIT_BYTES, maxDiskSize: IMAGE_DISK_LIMIT_BYTES }],
  ]);
});

test("Android, which has no such settings, isn't asked for them", () => {
  Platform.OS = "android";
  limitImageCaches();
  expect(mockConfigure).not.toHaveBeenCalled();
});

test("the record of cached photos and the saved lists go with the pictures", () => {
  clearImageCaches();
  expect(mockRemoveRecord).toHaveBeenCalledTimes(1);
});
