import { createApiError } from "@/lib/api/errors";
import { savePendingInvite } from "@/lib/pending-invite";
import { I18nProvider } from "@/providers/i18n-provider";
import { act, renderHook } from "@testing-library/react-native";
import { useOnboardingPhotoScreen } from "./use-onboarding-photo-screen";

const mockReplace = jest.fn();
jest.mock("expo-router", () => ({ router: { replace: (href: unknown) => mockReplace(href) } }));
jest.mock("@/hooks/use-block-hardware-back", () => ({ useBlockHardwareBack: () => undefined }));
jest.mock("./use-profile-card", () => ({ useProfileCard: () => ({ card: null }) }));

const mockLaunchCamera = jest.fn();
const mockLaunchLibrary = jest.fn();
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: () => Promise.resolve({ granted: true }),
  launchImageLibraryAsync: () => mockLaunchLibrary(),
  launchCameraAsync: () => mockLaunchCamera(),
}));

const mockPrepare = jest.fn();
jest.mock("../lib/avatar-image", () => ({
  prepareAvatarImage: (...args: unknown[]) => mockPrepare(...args),
}));

const mockUpload = jest.fn();
jest.mock("../api/mutations", () => ({
  useSetAvatarMutation: () => ({ mutateAsync: mockUpload, isPending: false }),
}));

const mockAlert = jest.fn();
jest.mock("react-native/Libraries/Alert/Alert", () => ({
  __esModule: true,
  default: { alert: (...args: unknown[]) => mockAlert(...args) },
}));

const image = { uri: "file://prepared.jpg", contentType: "image/jpeg" };
const square = { originX: 750, originY: 1250, width: 1500, height: 1500 };

const renderPicked = async () => {
  const hook = await renderHook(() => useOnboardingPhotoScreen(), { wrapper: I18nProvider });
  await act(async () => {
    hook.result.current.chooseFromLibrary();
  });
  return hook;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockLaunchLibrary.mockResolvedValue({
    canceled: false,
    assets: [{ uri: "file://IMG_0042.jpg", width: 3000, height: 4000 }],
  });
  mockPrepare.mockResolvedValue(image);
  mockUpload.mockResolvedValue({});
});

test("a picked photo waits in the crop", async () => {
  const { result } = await renderPicked();
  expect(result.current.crop.photo).toEqual({ uri: "file://IMG_0042.jpg", width: 3000, height: 4000 });
  expect(mockUpload).not.toHaveBeenCalled();
});

test("Use crops the framed square, uploads it, then goes to Home", async () => {
  const { result } = await renderPicked();

  await act(async () => {
    result.current.crop.onUse(square);
  });

  expect(mockPrepare).toHaveBeenCalledWith({ uri: "file://IMG_0042.jpg", width: 3000, height: 4000 }, square);
  expect(mockUpload).toHaveBeenCalledWith(image);
  expect(mockReplace).toHaveBeenCalledWith("/events");
  expect(result.current.crop.photo).toBeNull();
});

test("after the upload, a waiting invite opens instead of Home", async () => {
  savePendingInvite("k8Qm2");
  const { result } = await renderPicked();

  await act(async () => {
    result.current.crop.onUse(square);
  });

  expect(mockReplace).toHaveBeenCalledWith("/join/k8Qm2");
});

test("a failed upload says so and keeps the crop open", async () => {
  mockUpload.mockRejectedValue(createApiError("slow down", { status: 429, code: "RATE_LIMIT_EXCEEDED" }));
  const { result } = await renderPicked();

  await act(async () => {
    result.current.crop.onUse(square);
  });

  expect(mockAlert).toHaveBeenCalledWith("Couldn’t add your photo", expect.any(String));
  expect(mockReplace).not.toHaveBeenCalled();
  expect(result.current.crop.photo).not.toBeNull();
});

test("a photo the phone can't hand over says so", async () => {
  mockLaunchLibrary.mockRejectedValue(new Error("Failed to read picked image"));
  await renderPicked();
  expect(mockAlert).toHaveBeenCalledWith(
    "Couldn’t add your photo",
    expect.stringMatching(/^Couldn’t open what you picked\. If it’s only in iCloud/),
  );
});

test("a picker that fails says so the same way, from the camera too", async () => {
  mockLaunchCamera.mockRejectedValue(new Error("camera unavailable"));
  const { result } = await renderHook(() => useOnboardingPhotoScreen(), { wrapper: I18nProvider });

  await act(async () => {
    result.current.takePhoto();
  });

  expect(mockAlert).toHaveBeenCalledWith("Couldn’t add your photo", "Try again.");
  expect(result.current.crop.photo).toBeNull();
});

test("Cancel closes the crop and stays on the step", async () => {
  const { result } = await renderPicked();
  await act(async () => {
    result.current.crop.onCancel();
  });
  expect(result.current.crop.photo).toBeNull();
  expect(mockReplace).not.toHaveBeenCalled();
});
