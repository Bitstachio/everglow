import { renderWithI18n } from "@/testing/render";
import { screen } from "@testing-library/react-native";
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
  <Text testID="view">{JSON.stringify(useUsernameView(username, availability))}</Text>
);

const viewOf = async (username: string, over: Partial<UsernameAvailabilityState>) => {
  await renderWithI18n(<Probe username={username} availability={answer(over)} />);
  return JSON.parse(screen.getByTestId("view").children.join(""));
};

test("a name that is still too short says nothing, also when the check calls it wrong", async () => {
  expect(await viewOf("ad", { username: "ad", reason: "INVALID_FORMAT" })).toEqual({ kind: "idle" });
});

test("a check that failed says so, not that the name is taken", async () => {
  expect(await viewOf("ada", {})).toEqual({
    kind: "notice",
    message: "Couldn’t check that one. Keep typing to try again.",
  });
});

test("a reserved name counts as taken, with the free ones it came with", async () => {
  expect(await viewOf("ada", { reason: "RESERVED", suggestions: ["ada.l"] })).toEqual({
    kind: "taken",
    suggestions: ["ada.l"],
  });
});
