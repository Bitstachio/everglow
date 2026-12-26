import "@/testing/photo-cropper-mock";
import { renderWithI18n } from "@/testing/render";
import { colorTokens } from "@/theme/tokens";
import { screen } from "@testing-library/react-native";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { PhotoCropModal } from "./photo-crop-modal";

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
};

const samplePhoto = { uri: "file:///photo.jpg", width: 1200, height: 900 };

test("extends behind Android system bars and paints the viewer backdrop on the gesture root", async () => {
  await renderWithI18n(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <View>
        <PhotoCropModal photo={samplePhoto} shape="round" onCancel={jest.fn()} onUse={jest.fn()} />
      </View>
    </SafeAreaProvider>,
  );

  const gestureRoot = screen.getByTestId("photo-cropper").parent;
  const modal = gestureRoot?.parent;
  expect(modal).toHaveProp("statusBarTranslucent", true);
  expect(modal).toHaveProp("navigationBarTranslucent", true);
  expect(gestureRoot).toHaveStyle({ flex: 1, backgroundColor: colorTokens.viewer });
});
