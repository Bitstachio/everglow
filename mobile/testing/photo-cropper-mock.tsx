import type { ComponentProps } from "react";
import "react-native-gesture-handler/jestSetup";

// The crop modal's root view installs native gesture handling, which Jest
// lacks; a plain view stands in for it.
jest.mock("react-native-gesture-handler", () => {
  const { View } = jest.requireActual("react-native");
  return { ...jest.requireActual("react-native-gesture-handler"), GestureHandlerRootView: View };
});

// The cropper's gestures need the native worklets runtime. The stand-in
// reports the photo unmoved, as the real one does on layout.
jest.mock("@/components/photo-cropper", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  const { View } = jest.requireActual("react-native");
  return {
    PhotoCropper: ({ window, onChange }: ComponentProps<typeof import("@/components/photo-cropper").PhotoCropper>) => {
      useEffect(() => onChange(window, { scale: 1, x: 0, y: 0 }), [window, onChange]);
      return <View testID="photo-cropper" />;
    },
  };
});
