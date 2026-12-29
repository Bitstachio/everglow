import { Platform } from "react-native";
import { clearImageCaches, IMAGE_MEMORY_LIMIT_BYTES, limitImageMemory } from "./image-cache";

const mockConfigure = jest.fn();
jest.mock("expo-image", () => ({ Image: { configureCache: (...args: unknown[]) => mockConfigure(...args) } }));

const mockRemoveRecord = jest.fn();
jest.mock("./cached-photos-file", () => ({ removeCachedPhotosFiles: () => mockRemoveRecord() }));

const system = Platform.OS;
afterEach(() => {
  Platform.OS = system;
  mockConfigure.mockReset();
});

test("an iPhone keeps a limited amount of pictures in memory, and its disk cache as it was", () => {
  Platform.OS = "ios";
  limitImageMemory();
  expect(mockConfigure.mock.calls).toEqual([[{ maxMemoryCost: IMAGE_MEMORY_LIMIT_BYTES }]]);
});

test("Android, which has no such setting, isn't asked for one", () => {
  Platform.OS = "android";
  limitImageMemory();
  expect(mockConfigure).not.toHaveBeenCalled();
});

test("the record of cached photos and the saved lists go with the pictures", () => {
  clearImageCaches();
  expect(mockRemoveRecord).toHaveBeenCalledTimes(1);
});
