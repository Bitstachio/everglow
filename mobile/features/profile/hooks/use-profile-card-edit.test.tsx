import { createApiError, createConnectionError } from "@/lib/api/errors";
import { I18nProvider } from "@/providers/i18n-provider";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";
import { useProfileCardEdit } from "./use-profile-card-edit";

const mockRefreshProfile = jest.fn();
const mockMutateAsync = jest.fn();
let mockAvailableAt: string | null = null;
let mockCanSubmit = false;

jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({
    user: {
      details: { name: "Ada Lovelace", username: "ada.lovelace", usernameChangeAvailableAt: mockAvailableAt },
    },
    refreshProfile: () => mockRefreshProfile(),
  }),
}));
jest.mock("../api/mutations", () => ({
  useUpdateProfileMutation: () => ({ mutateAsync: (...args: unknown[]) => mockMutateAsync(...args) }),
}));
jest.mock("./use-change-avatar", () => ({
  useChangeAvatar: () => ({
    hasAvatar: false,
    isUpdatingAvatar: false,
    handleChangeAvatar: jest.fn(),
    avatarMenu: {
      visible: false,
      title: "",
      options: [],
      asking: null,
      onChoose: jest.fn(),
      onClose: jest.fn(),
      onClosed: jest.fn(),
    },
    avatarCrop: { photo: null, onCancel: jest.fn(), onUse: jest.fn() },
  }),
}));
jest.mock("./use-username-availability", () => ({
  useUsernameAvailability: () => ({
    status: mockCanSubmit ? "available" : "idle",
    username: "ada.lovelace",
    reason: null,
    message: null,
    canSubmit: mockCanSubmit,
    suggestions: [],
  }),
}));

const render = () => renderHook(() => useProfileCardEdit(), { wrapper: I18nProvider });

beforeEach(() => {
  // Keep reopen dates ahead of "now" so these cases stay stable across years.
  jest.useFakeTimers({ now: new Date(2026, 10, 1, 12) });
  jest.clearAllMocks();
  mockAvailableAt = null;
  mockCanSubmit = false;
  mockMutateAsync.mockResolvedValue({});
  mockRefreshProfile.mockResolvedValue(null);
});

afterEach(() => {
  jest.useRealTimers();
});

test("the name opens in a sheet and leaves the card as it is", async () => {
  const { result } = await render();
  expect(result.current.nameVisible).toBe(false);

  await act(() => result.current.startName());
  expect(result.current.nameVisible).toBe(true);
  expect(result.current.editing).toBeNull();

  await act(() => result.current.cancelName());
  expect(result.current.nameVisible).toBe(false);
});

test("reopening the name sheet starts from the saved name", async () => {
  const { result } = await render();

  await act(() => result.current.startName());
  await act(() => result.current.nameForm.setValue("name", "Grace", { shouldDirty: true }));
  await act(() => result.current.cancelName());
  await act(() => result.current.startName());

  expect(result.current.nameForm.getValues("name")).toBe("Ada Lovelace");
});

test("says the date a username opens again once both changes are used", async () => {
  mockAvailableAt = new Date(2026, 10, 30, 12).toISOString();
  const { result } = await render();
  expect(result.current.opensOn).toBe("Mon, 30 Nov");
});

test("keeps the year when that date is outside the current year", async () => {
  mockAvailableAt = new Date(2027, 5, 15, 12).toISOString();
  const { result } = await render();
  expect(result.current.opensOn).toBe("Tue, 15 Jun 2027");
});

test("a date in the past means the username can change now", async () => {
  mockAvailableAt = new Date(Date.now() - 86_400_000).toISOString();
  const { result } = await render();
  expect(result.current.opensOn).toBeNull();
});

test("cancel does not close or reset the username editor while a save is in flight", async () => {
  mockCanSubmit = true;
  let failSave: (error: unknown) => void = () => undefined;
  mockMutateAsync.mockReturnValue(new Promise<void>((_resolve, reject) => (failSave = reject)));

  const { result } = await render();
  await act(() => result.current.startUsername());
  await act(() => result.current.usernameForm.setValue("username", "ada.l", { shouldDirty: true }));

  let submitPromise: Promise<void> = Promise.resolve();
  await act(async () => {
    submitPromise = result.current.onSaveUsername();
  });
  await waitFor(() => expect(result.current.usernameForm.formState.isSubmitting).toBe(true));

  // A second Return while the first save runs changes nothing.
  await act(() => result.current.onSaveUsername());
  expect(result.current.usernameForm.formState.isSubmitting).toBe(true);
  expect(mockMutateAsync).toHaveBeenCalledTimes(1);

  await act(() => result.current.cancel());
  expect(result.current.editing).toBe("username");
  expect(result.current.usernameForm.getValues("username")).toBe("ada.l");

  await act(async () => {
    failSave(createApiError("Server error", { status: 500 }));
    await submitPromise;
  });
  await waitFor(() => expect(result.current.usernameForm.formState.isSubmitting).toBe(false));
  expect(result.current.usernameSaveError).toBe("Something went wrong. Try again.");

  await act(() => result.current.cancel());
  expect(result.current.editing).toBeNull();
  expect(result.current.usernameForm.getValues("username")).toBe("ada.lovelace");
});

describe("a username save that fails after the page was swiped away is said once", () => {
  test.each([
    [
      "refused",
      createApiError("taken", { status: 409, code: "USERNAME_TAKEN" }),
      "Couldn’t change your username",
      expect.stringMatching(/taken/i),
    ],
    [
      "no answer",
      createConnectionError(new Error("timeout")),
      "We couldn’t confirm your username was changed",
      "Check your connection, then look at your username again.",
    ],
  ])("%s", async (_case, error, title, body) => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    mockCanSubmit = true;
    let failSave: (error: unknown) => void = () => undefined;
    mockMutateAsync.mockReturnValue(new Promise<void>((_resolve, reject) => (failSave = reject)));
    const { result, unmount } = await render();
    await act(() => result.current.startUsername());
    await act(() => result.current.usernameForm.setValue("username", "ada.l", { shouldDirty: true }));
    await act(async () => void result.current.onSaveUsername());
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalledTimes(1));

    await unmount();
    await act(async () => failSave(error));

    expect(alert.mock.calls).toEqual([[title, body]]);
    alert.mockRestore();
  });
});

test("a username without an answer isn't said to have failed", async () => {
  mockCanSubmit = true;
  mockMutateAsync.mockRejectedValue(createConnectionError(new Error("timeout")));
  const { result } = await render();
  await act(() => result.current.startUsername());
  await act(() => result.current.usernameForm.setValue("username", "ada.l", { shouldDirty: true }));
  await act(async () => void (await result.current.onSaveUsername()));
  expect(result.current.usernameSaveError).toBe(
    "We couldn’t confirm your username was changed. Check your connection, then look at your username again.",
  );
});
