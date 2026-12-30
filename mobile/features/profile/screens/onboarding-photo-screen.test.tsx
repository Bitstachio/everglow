import { MaxTextScale } from "@/constants/text-scale";
import { savePendingInvite } from "@/lib/pending-invite";
import "@/testing/photo-cropper-mock";
import { pressTwice } from "@/testing/press-twice";
import { renderWithI18n } from "@/testing/render";
import { screen, userEvent, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import OnboardingPhotoScreen from "./onboarding-photo-screen";

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
  router: { push: (href: unknown) => mockPush(href), replace: (href: unknown) => mockReplace(href) },
}));

const mockBlockHardwareBack = jest.fn();
jest.mock("@/hooks/use-block-hardware-back", () => ({ useBlockHardwareBack: () => mockBlockHardwareBack() }));

jest.mock("../hooks/use-profile-card", () => ({
  useProfileCard: () => ({
    firstName: "Maya",
    card: {
      title: "Joined Oct 2026",
      fields: [{ label: "Name", value: "Maya Chen" }],
      accessibilityLabel: "Your profile: Maya Chen, @maya.chen",
    },
  }),
}));

jest.mock("../api/mutations", () => ({
  useSetAvatarMutation: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

const mockCameraPermission = jest.fn();
const mockLaunchLibrary = jest.fn();
const mockLaunchCamera = jest.fn();
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: () => mockCameraPermission(),
  launchImageLibraryAsync: (options: unknown) => mockLaunchLibrary(options),
  launchCameraAsync: () => mockLaunchCamera(),
}));

const mockAlert = jest.fn();
jest.mock("react-native/Libraries/Alert/Alert", () => ({
  __esModule: true,
  default: { alert: (...args: unknown[]) => mockAlert(...args) },
}));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const renderStep = () =>
  renderWithI18n(<OnboardingPhotoScreen />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <SafeAreaProvider initialMetrics={initialMetrics}>{children}</SafeAreaProvider>
    ),
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockCameraPermission.mockResolvedValue({ granted: true });
});

test("shows the card waiting for a face, with no way back to the finished steps", async () => {
  await renderStep();
  expect(screen.getByText("Step 2 of 2")).toBeOnTheScreen();
  expect(screen.getByLabelText("Your profile: Maya Chen, @maya.chen")).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: "Add a face\nto the name." })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Back" })).not.toBeOnTheScreen();
  // Nor through Android's system back.
  expect(mockBlockHardwareBack).toHaveBeenCalled();
});

test("a chosen photo opens the round crop on this screen, uncropped", async () => {
  const user = userEvent.setup();
  mockLaunchLibrary.mockResolvedValue({
    canceled: false,
    assets: [{ uri: "file://IMG_0042.HEIC", width: 3024, height: 4032 }],
  });
  await renderStep();
  expect(screen.queryByText("Move and scale")).not.toBeOnTheScreen();

  await user.press(screen.getByRole("button", { name: "Choose from Photos" }));

  expect(await screen.findByText("Move and scale")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Use" })).toBeOnTheScreen();
  expect(mockLaunchLibrary).toHaveBeenCalledWith({ mediaTypes: ["images"], quality: 1 });
  // No separate crop route any more.
  expect(mockPush).not.toHaveBeenCalled();
});

test("Cancel on the crop goes back to the step", async () => {
  const user = userEvent.setup();
  mockLaunchLibrary.mockResolvedValue({
    canceled: false,
    assets: [{ uri: "file://IMG_0042.HEIC", width: 3024, height: 4032 }],
  });
  await renderStep();
  await user.press(screen.getByRole("button", { name: "Choose from Photos" }));
  await user.press(await screen.findByRole("button", { name: "Cancel" }));

  await waitFor(() => expect(screen.queryByText("Move and scale")).not.toBeOnTheScreen());
  expect(mockReplace).not.toHaveBeenCalled();
});

test("cancelling the library stays here", async () => {
  const user = userEvent.setup();
  mockLaunchLibrary.mockResolvedValue({ canceled: true, assets: null });
  await renderStep();
  await user.press(screen.getByRole("button", { name: "Choose from Photos" }));
  await waitFor(() => expect(mockLaunchLibrary).toHaveBeenCalled());
  expect(screen.queryByText("Move and scale")).not.toBeOnTheScreen();
});

test("says how to allow the camera when it was refused", async () => {
  const user = userEvent.setup();
  mockCameraPermission.mockResolvedValue({ granted: false });
  await renderStep();
  await user.press(screen.getByRole("button", { name: "Take a photo" }));
  await waitFor(() =>
    expect(mockAlert).toHaveBeenCalledWith(
      "No access to the camera",
      "Allow camera access in Settings to take a photo.",
      expect.any(Array),
    ),
  );
});

test.each([
  ["Take a photo", mockLaunchCamera],
  ["Choose from Photos", mockLaunchLibrary],
])("a second quick tap on %s opens nothing more", async (name, launch) => {
  launch.mockResolvedValue({ canceled: true, assets: null });
  await renderStep();
  await pressTwice(screen.getByRole("button", { name }));
  expect(launch).toHaveBeenCalledTimes(1);
  expect(mockAlert).not.toHaveBeenCalled();
});

test("large text stops growing before Skip covers the step", async () => {
  await renderStep();
  for (const words of ["Step 2 of 2", "Skip"]) {
    expect(screen.getByText(words)).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
  }
});

test("Skip goes straight to Home", async () => {
  const user = userEvent.setup();
  await renderStep();
  await user.press(screen.getByRole("button", { name: "Skip" }));
  expect(mockReplace).toHaveBeenCalledWith("/events");
});

test("Skip goes to the invite that brought them, when there is one", async () => {
  const user = userEvent.setup();
  savePendingInvite("k8Qm2");
  await renderStep();
  await user.press(screen.getByRole("button", { name: "Skip" }));
  expect(mockReplace).toHaveBeenCalledWith("/join/k8Qm2");
});

test("places the card and heading in a scroll view above the pinned actions", async () => {
  await renderStep();
  const scroll = screen.getByTestId("onboarding-photo-scroll");
  expect(scroll).toContainElement(screen.getByRole("header", { name: "Add a face\nto the name." }));
  expect(scroll).not.toContainElement(screen.getByRole("button", { name: "Take a photo" }));
});
