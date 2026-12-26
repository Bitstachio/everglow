import { onlineManager } from "@tanstack/react-query";
import { keepScreenOn } from "./keep-screen-on";

// What keeps the screen on right now.
const mockAwake = new Set<string>();
jest.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: async (tag: string) => void mockAwake.add(tag),
  deactivateKeepAwake: async (tag: string) => void mockAwake.delete(tag),
}));

afterEach(() => onlineManager.setOnline(true));

test("the screen stays on until all the work has ended", () => {
  const endUpload = keepScreenOn();
  const endSave = keepScreenOn();
  endUpload();
  expect(mockAwake.size).toBe(1);
  endSave();
  expect(mockAwake.size).toBe(0);
});

test("work that waits for the connection lets the screen turn off, and holds it again once back", () => {
  const end = keepScreenOn();
  onlineManager.setOnline(false);
  expect(mockAwake.size).toBe(0);
  onlineManager.setOnline(true);
  expect(mockAwake.size).toBe(1);
  end();
  expect(mockAwake.size).toBe(0);
});

test("work started offline holds the screen once the connection is back, and not after it ended", () => {
  onlineManager.setOnline(false);
  const end = keepScreenOn();
  expect(mockAwake.size).toBe(0);
  onlineManager.setOnline(true);
  expect(mockAwake.size).toBe(1);
  onlineManager.setOnline(false);
  end();
  onlineManager.setOnline(true);
  expect(mockAwake.size).toBe(0);
});
