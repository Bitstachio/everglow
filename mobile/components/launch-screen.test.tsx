import { renderWithI18n } from "@/testing/render";
import { act, fireEvent, screen } from "@testing-library/react-native";
import * as SplashScreen from "expo-splash-screen";
import { isLaunchScreenUp, LaunchCurtain, LaunchScreen, useHoldLaunch } from "./launch-screen";

let mockPathname = "/";
jest.mock("expo-router", () => ({ usePathname: () => mockPathname }));
jest.mock("expo-splash-screen", () => ({ hideAsync: jest.fn(async () => undefined) }));

beforeEach(() => {
  mockPathname = "/";
  jest.clearAllMocks();
  jest.useFakeTimers();
});
afterEach(() => jest.useRealTimers());

test("shows the name and says the session is loading, to screen readers only", async () => {
  await renderWithI18n(<LaunchScreen />);
  const launch = screen.getByRole("progressbar", { name: "Loading your events" });
  expect(launch).toBeOnTheScreen();
  expect(launch).toBeBusy();
  expect(screen.queryByText("Loading your events")).not.toBeOnTheScreen();
});

test.each(["load", "error"])("hides the native splash once its image fires %s, never before", async (event) => {
  await renderWithI18n(<LaunchScreen />);
  expect(SplashScreen.hideAsync).not.toHaveBeenCalled();

  fireEvent(screen.getByTestId("launch-wordmark"), event);

  expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1);
});

const drawWordmark = () => fireEvent(screen.getByTestId("launch-wordmark"), "load");

test("the curtain covers the start route and lifts once the first screen is reached", async () => {
  const { rerender } = await renderWithI18n(<LaunchCurtain ready={false} />);
  await drawWordmark();
  const wordmark = screen.getByTestId("launch-wordmark");
  await rerender(<LaunchCurtain ready />);
  // The same picture all along: a second one would blink while it loads.
  expect(screen.getByTestId("launch-wordmark")).toBe(wordmark);

  mockPathname = "/login";
  await rerender(<LaunchCurtain ready />);
  await act(async () => jest.advanceTimersByTime(400));
  expect(screen.queryByRole("progressbar")).not.toBeOnTheScreen();
});

test("a session known before the picture has drawn doesn't lift the curtain behind the native splash", async () => {
  mockPathname = "/events";
  await renderWithI18n(<LaunchCurtain ready />);
  await act(async () => jest.advanceTimersByTime(400));
  expect(screen.getByRole("progressbar")).toBeOnTheScreen();

  await drawWordmark();
  await act(async () => jest.advanceTimersByTime(400));
  expect(screen.queryByRole("progressbar")).not.toBeOnTheScreen();
});

test("the curtain stays while the session is still being checked", async () => {
  mockPathname = "/events";
  await renderWithI18n(<LaunchCurtain ready={false} />);
  await drawWordmark();
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(screen.getByRole("progressbar")).toBeOnTheScreen();
});

test("the curtain lifts anyway if the start route never redirects", async () => {
  await renderWithI18n(<LaunchCurtain ready />);
  await act(async () => jest.advanceTimersByTime(1600));
  expect(screen.getByRole("progressbar")).toBeOnTheScreen();
  await act(async () => jest.advanceTimersByTime(400));
  expect(screen.queryByRole("progressbar")).not.toBeOnTheScreen();
});

const FirstScreen = ({ waiting }: { waiting: boolean }) => {
  useHoldLaunch(waiting);
  return null;
};
const opened = (waiting: boolean | null) => (
  <>
    {waiting === null ? null : <FirstScreen waiting={waiting} />}
    <LaunchCurtain ready />
  </>
);

test.each([
  { how: "knows what to show", then: false },
  { how: "has made way for another", then: null },
])("the curtain waits for a first screen that isn't sure yet, until it $how", async ({ then }) => {
  mockPathname = "/join/k8Qm2";
  const { rerender } = await renderWithI18n(opened(true));
  await drawWordmark();
  await act(async () => jest.advanceTimersByTime(1000));
  expect(screen.getByRole("progressbar")).toBeOnTheScreen();

  await rerender(opened(then));
  // Still up as it starts to fade.
  expect(isLaunchScreenUp()).toBe(true);
  await act(async () => jest.advanceTimersByTime(400));
  expect(isLaunchScreenUp()).toBe(false);
  expect(screen.queryByRole("progressbar")).not.toBeOnTheScreen();
});

test("a first screen that never gets an answer is uncovered all the same", async () => {
  mockPathname = "/join/k8Qm2";
  await renderWithI18n(opened(true));
  await drawWordmark();
  await act(async () => jest.advanceTimersByTime(1600));
  await act(async () => jest.advanceTimersByTime(400));
  expect(screen.queryByRole("progressbar")).not.toBeOnTheScreen();
});
