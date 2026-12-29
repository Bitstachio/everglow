import { renderWithI18n } from "@/testing/render";
import { focusManager } from "@tanstack/react-query";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { BackHandler, Linking, Platform, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { RequiredUpdate } from "./required-update";

type Answer = string | null | undefined;
const mockAsk = jest.fn<Promise<Answer>, []>();
jest.mock("@/lib/api/required-update", () => ({ askForRequiredUpdate: () => mockAsk() }));

const STORE = "https://apps.apple.com/app/id1234567890";
const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

const start = () =>
  renderWithI18n(
    <SafeAreaProvider initialMetrics={METRICS}>
      <Text>Home</Text>
      <RequiredUpdate />
    </SafeAreaProvider>,
  );
/** Leaves the app and comes back to it. */
const comeBack = () =>
  act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
const page = () => screen.queryByRole("header", { name: "Update Everglow" });

beforeEach(() => {
  mockAsk.mockReset().mockResolvedValue(null);
  jest.spyOn(Linking, "openURL").mockResolvedValue(true);
});
afterEach(async () => {
  await act(async () => focusManager.setFocused(undefined));
  jest.restoreAllMocks();
});

test("the app is there while it asks, and stays without a clear answer", async () => {
  let give: (answer: Answer) => void = () => undefined;
  mockAsk.mockReturnValue(new Promise((resolve) => (give = resolve)));
  await start();
  expect(screen.getByText("Home")).toBeOnTheScreen();
  expect(page()).not.toBeOnTheScreen();
  await act(async () => give(undefined));
  expect(page()).not.toBeOnTheScreen();
});

test("a version that is too old gets the page, whose only button opens the store", async () => {
  mockAsk.mockResolvedValue(STORE);
  await start();
  expect(page()).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "This version no longer works, but nothing on your phone is lost.",
  );
  expect(screen.getAllByRole("button")).toHaveLength(1);
  await fireEvent.press(screen.getByRole("button", { name: "Open the App Store" }));
  expect(Linking.openURL).toHaveBeenCalledWith(STORE);
});

test("a limit that is raised shows at the next return", async () => {
  await start();
  mockAsk.mockResolvedValue(STORE);
  await comeBack();
  expect(page()).toBeOnTheScreen();
});

test("the page stays while it asks again and without an answer, and goes when the limit does", async () => {
  mockAsk.mockResolvedValue(STORE);
  await start();
  let give: (answer: Answer) => void = () => undefined;
  mockAsk.mockReturnValue(new Promise((resolve) => (give = resolve)));
  await comeBack();
  expect(page()).toBeOnTheScreen();
  await act(async () => give(undefined));
  expect(page()).toBeOnTheScreen();

  mockAsk.mockResolvedValue(null);
  await comeBack();
  expect(page()).not.toBeOnTheScreen();
  expect(screen.getByText("Home")).toBeOnTheScreen();
});

test("asks once at a time", async () => {
  mockAsk.mockReturnValue(new Promise(() => undefined));
  await start();
  await comeBack();
  expect(mockAsk).toHaveBeenCalledTimes(1);
});

test("on Android it is a modal over the others, names Google Play, and Back closes the app", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  const exitApp = jest.spyOn(BackHandler, "exitApp").mockImplementation(() => undefined);
  mockAsk.mockResolvedValue(STORE);
  await start();
  expect(screen.getByRole("button", { name: "Open Google Play" })).toBeOnTheScreen();
  const { onRequestClose } = screen.getByTestId("required-update").props as { onRequestClose: () => void };
  await act(async () => onRequestClose());
  expect(exitApp).toHaveBeenCalledTimes(1);
  expect(page()).toBeOnTheScreen();
});
