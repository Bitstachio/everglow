import { resolveWithin } from "./resolve-within";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test("gives the answer when it comes in time, and leaves no timer behind", async () => {
  await expect(resolveWithin(Promise.resolve("ada"), 100)).resolves.toBe("ada");
  expect(jest.getTimerCount()).toBe(0);
});

test("gives undefined once the time is up", async () => {
  const answer = resolveWithin(new Promise(() => undefined), 100);
  await jest.advanceTimersByTimeAsync(100);
  await expect(answer).resolves.toBeUndefined();
});

test("passes a failure on", async () => {
  await expect(resolveWithin(Promise.reject(new Error("no")), 100)).rejects.toThrow("no");
});
