import {
  mockCameraPermission,
  mockCameraView,
  mockReadPermission,
  mockRequestPermission,
} from "../testing/native-mocks";
import { pressTwice } from "@/testing/press-twice";
import { renderWithI18n } from "@/testing/render";
import { act, fireEvent, screen, userEvent, waitFor } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
// Settings is a native boundary the screen hook reaches.
import { AccessibilityInfo, Animated, AppState, Linking, type AppStateStatus } from "react-native";
import JoinScanScreen from "./join-scan-screen";

jest.mock("expo-clipboard", () => ({
  getStringAsync: jest.fn(),
}));

const mockRouter = { replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock("expo-router", () => ({
  router: {
    replace: (...args: unknown[]) => mockRouter.replace(...args),
    back: () => mockRouter.back(),
    canGoBack: () => mockRouter.canGoBack(),
  },
}));

const CODE = "0b9f6c1e-7f5a-4c1d-9d0e-3a4b5c6d7e8f";
const LINK = `https://everglow.social/join?code=${CODE}`;
const NOT_AN_INVITE = "There’s no Everglow invite in that.";

const getClipboard = Clipboard.getStringAsync as jest.MockedFunction<typeof Clipboard.getStringAsync>;

beforeEach(() => {
  jest.clearAllMocks();
  // The phone's answer when it no longer shows its question.
  mockRequestPermission.mockResolvedValue({ granted: false, canAskAgain: false, status: "denied" });
  mockCameraPermission.mockReturnValue({ granted: true, canAskAgain: true, status: "granted" } as never);
  mockRouter.canGoBack.mockReturnValue(true);
  getClipboard.mockResolvedValue("");
  jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
  // Finish sheet exit animations in the same turn so onClosed can run in tests.
  jest.spyOn(Animated, "parallel").mockImplementation(
    () =>
      ({
        start: (callback?: (result: { finished: boolean }) => void) => {
          callback?.({ finished: true });
        },
        stop: jest.fn(),
      }) as unknown as Animated.CompositeAnimation,
  );
});
afterEach(() => jest.restoreAllMocks());

const press = async (name: string | RegExp) => userEvent.setup().press(screen.getByRole("button", { name }));

/** Open the envelope from the paste sheet and wait until navigation runs after close. */
const openPastedEnvelope = async () => {
  const nativeDismiss = screen.getByTestId("paste-invite-sheet", { includeHiddenElements: true }).props.onDismiss as
    | (() => void)
    | undefined;
  await press("Open the invite");
  await act(async () => {
    nativeDismiss?.();
  });
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
};

describe("06.1 Scan", () => {
  test("says what to scan in one line under the viewfinder, then offers paste", async () => {
    await renderWithI18n(<JoinScanScreen />);

    expect(screen.getByRole("header", { name: "Join an event" })).toBeOnTheScreen();
    expect(screen.getByRole("header", { name: "Scan the invite QR code." })).toBeOnTheScreen();
    expect(screen.queryByText("Looking for")).not.toBeOnTheScreen();
    expect(screen.queryByText(/Any QR or link/)).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Paste a link instead" })).toBeOnTheScreen();
    expect(screen.getByTestId("camera")).toHaveProp("barcodeScannerSettings", { barcodeTypes: ["qr"] });
  });

  test("sizes the camera through its style, the only size a native view takes", async () => {
    await renderWithI18n(<JoinScanScreen />);
    expect(mockCameraView).toHaveBeenCalled();
    expect(mockCameraView.mock.lastCall?.[0]).not.toHaveProperty("className");
  });

  test("opens the envelope behind a scanned link, once", async () => {
    await renderWithI18n(<JoinScanScreen />);

    await fireEvent(screen.getByTestId("camera"), "barcodeScanned", { data: ` ${LINK} ` });
    await fireEvent(screen.getByTestId("camera"), "barcodeScanned", { data: LINK });

    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/join/[token]", params: { token: CODE } });
  });

  test("ignores a code with nothing in it", async () => {
    await renderWithI18n(<JoinScanScreen />);
    await fireEvent(screen.getByTestId("camera"), "barcodeScanned", { data: "   " });
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  test("says once that another code in view is no invite, and keeps scanning", async () => {
    const said = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions");
    let now = 1_000_000;
    jest.spyOn(Date, "now").mockImplementation(() => now);
    const seen = (data: string) => fireEvent(screen.getByTestId("camera"), "barcodeScanned", { data });
    await renderWithI18n(<JoinScanScreen />);

    for (let frame = 0; frame < 20; frame += 1) {
      await seen("https://menu.example.com/table/4");
      now += 500;
    }
    expect(screen.getByText(NOT_AN_INVITE)).toBeOnTheScreen();
    expect(said).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();

    // Pointed at again after looking away.
    now += 3000;
    await seen("https://menu.example.com/table/4");
    expect(said).toHaveBeenCalledTimes(2);

    await seen(LINK);
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/join/[token]", params: { token: CODE } });
  });

  test("turns the light on and off", async () => {
    await renderWithI18n(<JoinScanScreen />);
    expect(screen.getByTestId("camera")).toHaveProp("enableTorch", false);

    await press("Turn on the light");
    expect(screen.getByTestId("camera")).toHaveProp("enableTorch", true);

    await press("Turn off the light");
    expect(screen.getByTestId("camera")).toHaveProp("enableTorch", false);
  });

  test("closes back to where it was opened, or to the rolls", async () => {
    await renderWithI18n(<JoinScanScreen />);
    await press("Close");
    expect(mockRouter.back).toHaveBeenCalled();

    mockRouter.canGoBack.mockReturnValue(false);
    await press("Close");
    expect(mockRouter.replace).toHaveBeenCalledWith("/events");
  });

  test("asks for the camera the first time", async () => {
    mockCameraPermission.mockReturnValue({ granted: false, canAskAgain: true, status: "undetermined" } as never);
    await renderWithI18n(<JoinScanScreen />);

    await waitFor(() => expect(mockRequestPermission).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("camera")).not.toBeOnTheScreen();
  });

  test("doesn't say the camera is off while the phone asks for the first time", async () => {
    mockCameraPermission.mockReturnValue({ granted: false, canAskAgain: true, status: "undetermined" } as never);
    mockRequestPermission.mockReturnValue(new Promise(() => undefined));
    await renderWithI18n(<JoinScanScreen />);

    await waitFor(() => expect(mockRequestPermission).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("The camera is off")).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Allow the camera" })).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Paste a link instead" })).toBeOnTheScreen();
  });

  test.each([
    ["couldn't ask", () => Promise.reject(new Error("No activity"))],
    ["got no answer", async () => ({ granted: false, canAskAgain: true, status: "undetermined" })],
  ])("offers to ask again when the phone %s", async (_, request) => {
    mockCameraPermission.mockReturnValue({ granted: false, canAskAgain: true, status: "undetermined" } as never);
    mockRequestPermission.mockImplementationOnce(request);
    await renderWithI18n(<JoinScanScreen />);

    await press("Allow the camera");
    expect(mockRequestPermission).toHaveBeenCalledTimes(2);
  });

  test("waits while the camera permission is read", async () => {
    mockCameraPermission.mockReturnValue(null);
    await renderWithI18n(<JoinScanScreen />);

    expect(screen.queryByTestId("camera")).not.toBeOnTheScreen();
    expect(screen.queryByText("The camera is off")).not.toBeOnTheScreen();
    expect(mockRequestPermission).not.toHaveBeenCalled();
  });

  test("offers to allow the camera when it was refused, and keeps pasting open", async () => {
    mockCameraPermission.mockReturnValue({ granted: false, canAskAgain: true, status: "denied" } as never);
    await renderWithI18n(<JoinScanScreen />);

    expect(screen.getByText("The camera is off")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Turn on the light" })).not.toBeOnTheScreen();
    await press("Allow the camera");
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Paste a link instead" })).toBeOnTheScreen();
  });

  test("two quick taps on Allow the camera ask once", async () => {
    mockCameraPermission.mockReturnValue({ granted: false, canAskAgain: true, status: "denied" } as never);
    mockRequestPermission.mockReturnValue(new Promise(() => undefined));
    await renderWithI18n(<JoinScanScreen />);

    await pressTwice(screen.getByRole("button", { name: "Allow the camera" }));
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
  });

  test("sends them to Settings when the phone couldn't ask", async () => {
    mockCameraPermission.mockReturnValue({ granted: false, canAskAgain: false, status: "denied" } as never);
    mockRequestPermission.mockRejectedValueOnce(new Error("No activity"));
    await renderWithI18n(<JoinScanScreen />);

    await press("Open Settings");
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);
  });

  test("sends them to Settings once the system won't ask again", async () => {
    mockCameraPermission.mockReturnValue({ granted: false, canAskAgain: false, status: "denied" } as never);
    await renderWithI18n(<JoinScanScreen />);

    await press("Open Settings");
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["allowed", { granted: true, canAskAgain: true, status: "granted" }],
    ["refused", { granted: false, canAskAgain: true, status: "denied" }],
  ])("set to ask every time, the phone asks instead of opening Settings (%s)", async (_, answer) => {
    mockCameraPermission.mockReturnValue({ granted: false, canAskAgain: false, status: "denied" } as never);
    let reply: (value: typeof answer) => void = () => undefined;
    mockRequestPermission.mockReturnValue(new Promise((resolve) => (reply = resolve)));
    await renderWithI18n(<JoinScanScreen />);

    await pressTwice(screen.getByRole("button", { name: "Open Settings" }));
    expect(screen.getByRole("button", { name: "Open Settings" })).toBeOnTheScreen();
    await act(async () => reply(answer));
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    expect(Linking.openSettings).not.toHaveBeenCalled();
  });
});

describe("06.2 Paste a link", () => {
  test("reads the permission again on the way back from Settings", async () => {
    let onChange: (state: AppStateStatus) => void = () => undefined;
    jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
      onChange = listener as typeof onChange;
      return { remove: jest.fn() };
    });
    mockCameraPermission.mockReturnValue({ granted: false, canAskAgain: false, status: "denied" } as never);
    await renderWithI18n(<JoinScanScreen />);
    await press("Open Settings");

    onChange("background");
    expect(mockReadPermission).not.toHaveBeenCalled();
    onChange("active");
    expect(mockReadPermission).toHaveBeenCalledTimes(1);
  });

  test("offers the link in a message on the clipboard", async () => {
    getClipboard.mockResolvedValue(`Join Sam & Jo’s wedding on Everglow. Everyone’s photos go in one place.\n${LINK}`);
    await renderWithI18n(<JoinScanScreen />);

    await press("Paste a link instead");

    expect(await screen.findByText("Found on your clipboard")).toBeOnTheScreen();
    expect(screen.getByRole("header", { name: "From a message?" })).toBeOnTheScreen();
    expect(screen.getByLabelText("Invite link")).toHaveDisplayValue(LINK);
    expect(screen.getByTestId("camera", { includeHiddenElements: true }).props.onBarcodeScanned).toBeUndefined();

    await openPastedEnvelope();
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/join/[token]", params: { token: CODE } });
  });

  test("waits for the paste sheet to close before opening the envelope", async () => {
    getClipboard.mockResolvedValue(LINK);
    await renderWithI18n(<JoinScanScreen />);
    await press("Paste a link instead");
    await screen.findByText("Found on your clipboard");
    // iOS drops a screen presented over a modal that is still closing.
    const nativeDismiss = screen.getByTestId("paste-invite-sheet", { includeHiddenElements: true }).props.onDismiss as
      | (() => void)
      | undefined;

    await press("Open the invite");
    expect(mockRouter.replace).not.toHaveBeenCalled();

    await act(async () => {
      nativeDismiss?.();
    });
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/join/[token]", params: { token: CODE } });
  });

  test("back while the sheet closes opens nothing, and the next invite still opens", async () => {
    getClipboard.mockResolvedValue(LINK);
    const next = "7c1e4b2a-93d6-4f08-8a5b-1d2e3f4a5b6c";
    await renderWithI18n(<JoinScanScreen />);
    await press("Paste a link instead");
    await screen.findByText("Found on your clipboard");
    const sheet = screen.getByTestId("paste-invite-sheet", { includeHiddenElements: true });
    const nativeDismiss = sheet.props.onDismiss as (() => void) | undefined;
    const pressBack = sheet.props.onRequestClose as () => void;

    await press("Open the invite");
    await act(async () => pressBack());
    await act(async () => nativeDismiss?.());
    expect(mockRouter.replace).not.toHaveBeenCalled();

    await fireEvent(screen.getByTestId("camera"), "barcodeScanned", { data: `https://everglow.social/join/${next}` });
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/join/[token]", params: { token: next } });
  });

  test("leaves the field empty when the clipboard holds something else", async () => {
    getClipboard.mockResolvedValue("see you at 8");
    await renderWithI18n(<JoinScanScreen />);

    await press("Paste a link instead");

    await waitFor(() => expect(getClipboard).toHaveBeenCalled());
    expect(screen.getByLabelText("Invite link")).toHaveDisplayValue("");
    expect(screen.queryByText("Found on your clipboard")).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Open the invite" })).toBeDisabled();
  });

  test("opens a link typed in, without claiming it came from the clipboard", async () => {
    getClipboard.mockRejectedValue(new Error("denied"));
    await renderWithI18n(<JoinScanScreen />);
    await press("Paste a link instead");

    await userEvent.setup().paste(screen.getByLabelText("Invite link"), `everglow.social/join/${CODE}`);

    expect(screen.queryByText("Found on your clipboard")).not.toBeOnTheScreen();
    await openPastedEnvelope();
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/join/[token]", params: { token: CODE } });
  });

  test("opens the invite in a message with more after the link", async () => {
    await renderWithI18n(<JoinScanScreen />);
    await press("Paste a link instead");
    await userEvent.setup().paste(screen.getByLabelText("Invite link"), `${LINK} see you Saturday`);
    await openPastedEnvelope();
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/join/[token]", params: { token: CODE } });
  });

  test("stays on the sheet and says so when there is no invite in the text", async () => {
    await renderWithI18n(<JoinScanScreen />);
    await press("Paste a link instead");
    const field = screen.getByLabelText("Invite link");
    await userEvent.setup().paste(field, "https://menu.example.com/table/4");
    await press("Open the invite");

    expect(screen.getByRole("alert", { name: NOT_AN_INVITE })).toBeOnTheScreen();
    expect(field).toHaveDisplayValue("https://menu.example.com/table/4");
    expect(mockRouter.replace).not.toHaveBeenCalled();

    await fireEvent.changeText(field, LINK);
    expect(screen.queryByText(NOT_AN_INVITE)).not.toBeOnTheScreen();
    await openPastedEnvelope();
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/join/[token]", params: { token: CODE } });
  });

  test("an edited clipboard link is theirs now", async () => {
    getClipboard.mockResolvedValue(LINK);
    await renderWithI18n(<JoinScanScreen />);
    await press("Paste a link instead");
    await screen.findByText("Found on your clipboard");

    await fireEvent.changeText(screen.getByLabelText("Invite link"), LINK.slice(0, -1));

    expect(screen.queryByText("Found on your clipboard")).not.toBeOnTheScreen();
  });
});
