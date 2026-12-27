import type { ComponentProps, ReactNode } from "react";
import type { CameraView } from "expo-camera";
import "@/testing/photo-cropper-mock";

export const mockRequestPermission = jest.fn();
export const mockReadPermission = jest.fn();
/** What the native camera view was given. */
export const mockCameraView = jest.fn();
export const mockCameraPermission = jest.fn((): { granted: boolean } | null => ({ granted: true }));

const DEFAULT_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };
export const mockSafeAreaInsets = jest.fn(() => DEFAULT_INSETS);

jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    useSafeAreaInsets: () => mockSafeAreaInsets() ?? DEFAULT_INSETS,
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
    SafeAreaView: View,
    SafeAreaProvider: ({ children }: { children: ReactNode }) => children,
  };
});
jest.mock("react-native-qrcode-svg", () => {
  const { View } = jest.requireActual("react-native");
  return {
    __esModule: true,
    default: ({ value }: { value: string }) => <View accessibilityLabel={`QR code: ${value}`} />,
  };
});
jest.mock("expo-camera", () => {
  const { View } = jest.requireActual("react-native");
  return {
    useCameraPermissions: () => [mockCameraPermission(), mockRequestPermission, mockReadPermission],
    CameraView: (props: ComponentProps<typeof CameraView>) => {
      mockCameraView(props);
      return <View {...props} testID="camera" />;
    },
  };
});

// React Native's default mock discards props; retain the native event boundary.
jest.mock("react-native/Libraries/Components/RefreshControl/RefreshControl", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: import("react-native").RefreshControlProps) => <View {...props} /> };
});

// Reanimated runs its worklets on the JS thread in Jest; the viewer's pager
// needs the worklets runtime stand-in that ships with the library.
jest.mock("react-native-worklets", () => jest.requireActual("react-native-worklets/src/mock"));

export const mockSharePhotos = jest.fn().mockResolvedValue({ success: true });
jest.mock("react-native-share", () => ({
  __esModule: true,
  default: { open: (...args: unknown[]) => mockSharePhotos(...args) },
}));

jest.mock("expo-localization", () => ({
  getLocales: () => [{ languageTag: "en-CA" }],
  getCalendars: () => [{ timeZone: "America/Toronto" }],
}));
