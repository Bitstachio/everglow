import { I18nProvider } from "@/providers/i18n-provider";
import { act, renderHook } from "@testing-library/react-native";
import { ARRIVAL_NOTE_MS, useArrivalNote } from "./use-arrival-note";

let mockParams: { arrival?: string } = {};
const mockSetParams = jest.fn();
const mockNavigation = { setParams: (...args: unknown[]) => mockSetParams(...args) };
jest.mock("expo-router", () => ({
  useNavigation: () => mockNavigation,
  useLocalSearchParams: () => mockParams,
}));

beforeEach(() => {
  mockParams = {};
  mockSetParams.mockReset();
});

const render = (viewsOnly = false) => renderHook(() => useArrivalNote(viewsOnly), { wrapper: I18nProvider });

test("says you're in after joining", async () => {
  mockParams = { arrival: "joined" };
  const { result } = await render();
  expect(result.current).toBe("You’re in the event");
});

test("says when they were already on the roll", async () => {
  mockParams = { arrival: "already" };
  const { result } = await render();
  expect(result.current).toBe("You’re already in this event");
});

test("tells someone who can only look who can let them add photos", async () => {
  mockParams = { arrival: "already" };
  const { result } = await render(true);
  expect(result.current).toBe("You’re in as a viewer. An organizer can let you add photos.");
});

test("shows nothing on a roll opened any other way", async () => {
  const { result } = await render();
  expect(result.current).toBeNull();
});

test("goes after a few seconds and clears the route, so coming back doesn't repeat it", async () => {
  jest.useFakeTimers();
  try {
    mockParams = { arrival: "already" };
    const { result } = await render();
    await act(async () => {
      jest.advanceTimersByTime(ARRIVAL_NOTE_MS);
    });
    expect(result.current).toBeNull();
    expect(mockSetParams).toHaveBeenCalledWith({ arrival: undefined });
  } finally {
    jest.useRealTimers();
  }
});
