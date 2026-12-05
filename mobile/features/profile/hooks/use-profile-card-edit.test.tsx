import { I18nProvider } from "@/providers/i18n-provider";
import { act, renderHook } from "@testing-library/react-native";
import { useProfileCardEdit } from "./use-profile-card-edit";

const mockRefreshProfile = jest.fn();
let mockAvailableAt: string | null = null;

jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({
    user: {
      details: { name: "Ada Lovelace", username: "ada.lovelace", usernameChangeAvailableAt: mockAvailableAt },
    },
    refreshProfile: () => mockRefreshProfile(),
  }),
}));
jest.mock("../api/mutations", () => ({ useUpdateProfileMutation: () => ({ mutateAsync: jest.fn() }) }));
jest.mock("./use-change-avatar", () => ({
  useChangeAvatar: () => ({
    hasAvatar: false,
    isUpdatingAvatar: false,
    handleChangeAvatar: jest.fn(),
    avatarCrop: { photo: null, onCancel: jest.fn(), onUse: jest.fn() },
  }),
}));
jest.mock("./use-username-availability", () => ({
  useUsernameAvailability: () => ({
    status: "idle",
    username: "ada.lovelace",
    reason: null,
    message: null,
    canSubmit: false,
    suggestions: [],
  }),
}));

const render = () => renderHook(() => useProfileCardEdit(), { wrapper: I18nProvider });

beforeEach(() => {
  // Keep reopen dates ahead of "now" so these cases stay stable across years.
  jest.useFakeTimers({ now: new Date(2026, 10, 1, 12) });
  jest.clearAllMocks();
  mockAvailableAt = null;
  mockRefreshProfile.mockResolvedValue(null);
});

afterEach(() => {
  jest.useRealTimers();
});

test("opens and cancels name editing without leaving a draft mode", async () => {
  const { result } = await render();
  expect(result.current.editing).toBeNull();

  await act(() => result.current.startName());
  expect(result.current.editing).toBe("name");
  await act(() => result.current.nameForm.setValue("name", "Grace", { shouldDirty: true }));
  await act(() => result.current.cancel());

  expect(result.current.editing).toBeNull();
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
