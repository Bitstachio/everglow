import { I18nProvider } from "@/providers/i18n-provider";
import { renderHook, waitFor } from "@testing-library/react-native";
import { useUsageScreen } from "./use-usage-screen";

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
jest.mock("expo-router", () => ({
  router: {
    back: () => mockBack(),
    replace: (path: string) => mockReplace(path),
    canGoBack: () => mockCanGoBack,
  },
}));

let mockSuspended = false;
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ isSuspended: mockSuspended }),
}));

let mockLimits: unknown;
const mockRefetch = jest.fn();
jest.mock("../api/queries", () => ({
  useMyLimitsQuery: ({ enabled }: { enabled?: boolean } = {}) => ({
    data: enabled === false ? undefined : mockLimits,
    isLoading: false,
    isError: false,
    refetch: mockRefetch,
  }),
}));

const render = () => renderHook(() => useUsageScreen(), { wrapper: I18nProvider });

beforeEach(() => {
  jest.clearAllMocks();
  mockSuspended = false;
  mockCanGoBack = true;
  mockLimits = {
    plan: "FREE",
    limits: { activeEvents: 2 },
    usage: { activeEvents: 1 },
  };
});

test("shows free-plan usage and restrictions from the API", async () => {
  const { result } = await render();

  expect(result.current.title).toBe("Usage");
  expect(result.current.usage).toEqual({
    lead: "You’re running",
    dim: "1 of 2 events.",
  });
  expect(result.current.rows).toEqual([
    { id: "active", label: "Active events", value: "2 at once" },
    { id: "members", label: "People per event", value: "30" },
    { id: "storage", label: "Storage per event", value: "3 GB" },
  ]);
});

test.each([
  [1, "1 event."],
  [4, "4 events."],
])("omits the of-limit copy when the account has no cap: %i", async (activeEvents, dim) => {
  mockLimits = {
    plan: "FREE",
    limits: { activeEvents: null },
    usage: { activeEvents },
  };
  const { result } = await render();

  expect(result.current.usage?.dim).toBe(dim);
  expect(result.current.rows[0]).toMatchObject({ value: "No limit" });
});

test("skips the limits query while the account is suspended", async () => {
  mockSuspended = true;
  const { result } = await render();
  expect(result.current.usage).toBeNull();
  expect(result.current.rows).toEqual([]);
});

test("Back returns to You when there is nothing to go back to", async () => {
  mockCanGoBack = false;
  const { result } = await render();
  result.current.onBack();
  expect(mockReplace).toHaveBeenCalledWith("/account-settings");
  expect(mockBack).not.toHaveBeenCalled();
});

test("Retry asks the limits query again", async () => {
  const { result } = await render();
  result.current.onRetry();
  await waitFor(() => expect(mockRefetch).toHaveBeenCalledTimes(1));
});
