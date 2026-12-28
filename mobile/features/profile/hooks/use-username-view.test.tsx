import { renderWithI18n } from "@/testing/render";
import { act, renderHook, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import type { UsernameAvailabilityState } from "../lib/username";
import { useUsernameView } from "./use-username-view";

const answer = (over: Partial<UsernameAvailabilityState>): UsernameAvailabilityState => ({
  status: "unavailable",
  username: "ada",
  reason: null,
  message: null,
  canSubmit: false,
  suggestions: [],
  ...over,
});

const Probe = ({ username, availability }: { username: string; availability: UsernameAvailabilityState }) => (
  <Text testID="view">{JSON.stringify(useUsernameView(username, availability).view)}</Text>
);

const viewOf = async (username: string, over: Partial<UsernameAvailabilityState>) => {
  await renderWithI18n(<Probe username={username} availability={answer(over)} />);
  return JSON.parse(screen.getByTestId("view").children.join(""));
};

const hint = { kind: "hint", message: "At least 3 characters" };

test("a name that is still too short gets a hint, also when the check calls it wrong", async () => {
  expect(await viewOf("ad", { username: "ad", reason: "INVALID_FORMAT" })).toEqual(hint);
});

test("a short name is a mistake once the field is left, and a hint again from the next key on", async () => {
  const { result, rerender } = await renderHook(
    ({ username }: { username: string }) => useUsernameView(username, answer({ status: "idle", username })),
    { initialProps: { username: "ad" } },
  );
  expect(result.current.view).toEqual(hint);

  await act(async () => result.current.onLeaveField());
  expect(result.current.view).toEqual({ kind: "notice", message: "At least 3 characters" });

  await rerender({ username: "a" });
  expect(result.current.view).toEqual(hint);
  await rerender({ username: "ad" });
  expect(result.current.view).toEqual(hint);
});

test("an empty field says nothing when it is left", async () => {
  const { result } = await renderHook(() => useUsernameView("", answer({ status: "idle", username: "" })));
  await act(async () => result.current.onLeaveField());
  expect(result.current.view).toEqual({ kind: "idle" });
});

test("a name that went while it was being saved is taken, whatever the check said before", async () => {
  const { result } = await renderHook(() => useUsernameView("ada", answer({ status: "available" })));
  expect(result.current.view).toEqual({ kind: "available" });
  await act(async () => result.current.onTaken());
  expect(result.current.view).toEqual({ kind: "taken", suggestions: [] });
});

test("a check that failed says so, not that the name is taken", async () => {
  const retry = jest.fn();
  const { result } = await renderHook(() => useUsernameView("ada", answer({ retry })));
  expect(result.current.view).toEqual({ kind: "checkFailed", onRetry: retry });
});

test("a reserved name counts as taken, with the free ones it came with", async () => {
  expect(await viewOf("ada", { reason: "RESERVED", suggestions: ["ada.l"] })).toEqual({
    kind: "taken",
    suggestions: ["ada.l"],
  });
});
