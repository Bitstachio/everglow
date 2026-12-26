import { act, renderHook, waitFor } from "@testing-library/react-native";
import { createApiError } from "@/lib/api/errors";
import { useUsernameAvailability } from "./use-username-availability";

const mockCheck = jest.fn();
jest.mock("../api/queries", () => ({
  checkUsernameAvailability: (...args: unknown[]) => mockCheck(...args),
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockCheck.mockResolvedValue({ username: "ada.lovelace", available: true, reason: null });
});

afterEach(() => {
  jest.useRealTimers();
});

test("treats the current username as available without calling the API", async () => {
  const { result } = await renderHook(() =>
    useUsernameAvailability("ada.lovelace", { currentUsername: "ada.lovelace" }),
  );

  expect(result.current).toMatchObject({ status: "available", canSubmit: true });
  expect(mockCheck).not.toHaveBeenCalled();
});

test("short-circuits invalid format without calling the API", async () => {
  const { result } = await renderHook(() => useUsernameAvailability("ab"));

  expect(result.current).toMatchObject({
    status: "unavailable",
    reason: "INVALID_FORMAT",
    canSubmit: false,
  });
  expect(mockCheck).not.toHaveBeenCalled();
});

test("debounces and reports an available username", async () => {
  const { result } = await renderHook(() => useUsernameAvailability("ada.lovelace"));

  expect(result.current.status).toBe("checking");
  await act(async () => {
    jest.advanceTimersByTime(300);
  });

  await waitFor(() => expect(result.current.status).toBe("available"));
  expect(result.current.canSubmit).toBe(true);
  expect(mockCheck).toHaveBeenCalledWith("ada.lovelace", { name: undefined, signal: expect.any(AbortSignal) });
});

test("reports taken usernames from the API with the suggestions built from the name", async () => {
  mockCheck.mockResolvedValue({
    username: "maya",
    available: false,
    reason: "TAKEN",
    suggestions: ["maya.chen", "mayachen"],
  });
  const { result } = await renderHook(() => useUsernameAvailability("maya", { name: "Maya Chen" }));

  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  await waitFor(() => expect(result.current.status).toBe("unavailable"));
  expect(result.current).toMatchObject({
    reason: "TAKEN",
    message: "This username is taken",
    canSubmit: false,
    suggestions: ["maya.chen", "mayachen"],
  });
  expect(mockCheck).toHaveBeenCalledWith("maya", { name: "Maya Chen", signal: expect.any(AbortSignal) });
});

test("pauses after RATE_LIMIT_EXCEEDED until Retry-After elapses", async () => {
  mockCheck.mockRejectedValueOnce(
    createApiError("Too many requests", { status: 429, code: "RATE_LIMIT_EXCEEDED", retryAfterSeconds: 2 }),
  );
  const { result } = await renderHook(() => useUsernameAvailability("ada.lovelace"));

  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  await waitFor(() => expect(result.current.status).toBe("paused"));
  expect(result.current.canSubmit).toBe(false);

  mockCheck.mockResolvedValue({ username: "ada.lovelace", available: true, reason: null });
  await act(async () => {
    jest.advanceTimersByTime(2000);
  });
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  await waitFor(() => expect(result.current.status).toBe("available"));
});

test("typing the name does not check a free username again", async () => {
  const { result, rerender } = await renderHook(
    ({ name }: { name: string }) => useUsernameAvailability("ada.lovelace", { name }),
    { initialProps: { name: "Ada" } },
  );
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  await waitFor(() => expect(result.current.status).toBe("available"));

  for (const name of ["Ada L", "Ada Lo"]) {
    await rerender({ name });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
  }
  expect(result.current.status).toBe("available");
  expect(mockCheck).toHaveBeenCalledTimes(1);
});

test("a taken username is checked again for the name typed since, so its suggestions fit", async () => {
  mockCheck.mockResolvedValue({ username: "maya", available: false, reason: "TAKEN", suggestions: ["maya.c"] });
  const { result, rerender } = await renderHook(
    ({ name }: { name: string }) => useUsernameAvailability("maya", { name }),
    { initialProps: { name: "Maya" } },
  );
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  await waitFor(() => expect(result.current.status).toBe("unavailable"));

  await rerender({ name: "Maya Chen" });
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  expect(mockCheck).toHaveBeenCalledTimes(2);
  expect(mockCheck).toHaveBeenLastCalledWith("maya", { name: "Maya Chen", signal: expect.any(AbortSignal) });
});

test("a check that failed waits, and asks again for the same name when retried", async () => {
  mockCheck.mockRejectedValueOnce(new Error("offline"));
  const { result } = await renderHook(() => useUsernameAvailability("ada.lovelace"));
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  await waitFor(() => expect(result.current).toMatchObject({ status: "unavailable", reason: null, canSubmit: false }));

  // Not by itself, however long it takes.
  await act(async () => {
    jest.advanceTimersByTime(60_000);
  });
  expect(mockCheck).toHaveBeenCalledTimes(1);

  await act(async () => result.current.retry?.());
  expect(result.current).toMatchObject({ status: "checking", canSubmit: false });
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  await waitFor(() => expect(result.current).toMatchObject({ status: "available", canSubmit: true }));
  expect(mockCheck).toHaveBeenCalledTimes(2);
});
