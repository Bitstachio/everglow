import { I18nProvider } from "@/providers/i18n-provider";
import { act, screen } from "@testing-library/react-native";
import { router, Stack, useGlobalSearchParams } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { Text } from "react-native";
import { ARRIVAL_NOTE_MS, useArrivalNote } from "../hooks/use-arrival-note";

// The real router reads the safe area through its context, which the shared native mocks leave out.
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("react-native-worklets", () => jest.requireActual("react-native-worklets/src/mock"));

const Event = () => <Text>{useArrivalNote() ?? "No note"}</Text>;
const Params = () => <Text testID="params">{JSON.stringify(useGlobalSearchParams())}</Text>;
const params = () => JSON.parse(screen.getByTestId("params").props.children as string) as object;

test("the arrival is over after a few seconds, also when another screen was opened meanwhile", async () => {
  await renderRouter(
    {
      _layout: () => (
        <I18nProvider>
          <Stack screenOptions={{ headerShown: false }} />
          <Params />
        </I18nProvider>
      ),
      "events/[id]/index": Event,
      "events/[id]/people": () => <Text>People</Text>,
    },
    { initialUrl: "/events/roll-1?arrival=already" },
  );
  expect(params()).toEqual({ id: "roll-1", arrival: "already" });
  await act(async () => router.push("/events/roll-1/people"));
  await act(async () => jest.advanceTimersByTime(ARRIVAL_NOTE_MS));
  expect(params()).toEqual({ id: "roll-1" });

  await act(async () => router.back());
  expect(screen.getByText("No note")).toBeOnTheScreen();
  // Whoever leaves the event now sees it slide away, as any other.
  expect(params()).toEqual({ id: "roll-1" });
});
