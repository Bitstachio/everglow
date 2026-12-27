import { screen } from "@testing-library/react-native";
import { MaxTextScale } from "@/constants/text-scale";
import { renderWithI18n } from "@/testing/render";
import { PhotoCropModal } from "./photo-crop-modal";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock("react-native-gesture-handler", () => {
  const { View } = jest.requireActual("react-native");
  return { GestureHandlerRootView: View };
});

jest.mock("@/components/photo-cropper", () => {
  const { View } = jest.requireActual("react-native");
  return { PhotoCropper: () => <View testID="photo-cropper" /> };
});

const photo = { uri: "file:///photo.jpg", width: 1200, height: 1200 };

test("uses a minimum height with vertical padding for the top header bar", async () => {
  await renderWithI18n(<PhotoCropModal photo={photo} shape="round" onCancel={jest.fn()} onUse={jest.fn()} />);
  const headerBar = screen.getByText("Move and scale").parent;
  expect(headerBar).toHaveProp("className", expect.stringMatching(/(^| )min-h-14( |$)/));
  expect(headerBar).toHaveProp("className", expect.stringMatching(/(^| )py-1\.5( |$)/));
  expect(headerBar).not.toHaveProp("className", expect.stringMatching(/(^| )h-/));
});

test("balances the cancel and use action slots so the crop title stays centered", async () => {
  await renderWithI18n(<PhotoCropModal photo={photo} shape="round" onCancel={jest.fn()} onUse={jest.fn()} />);
  const cancelSlot = screen.getByRole("button", { name: "Cancel" }).parent;
  const useSlot = screen.getByRole("button", { name: "Use" }).parent;
  expect(cancelSlot).toHaveProp("className", expect.stringMatching(/(^| )flex-1( |$)/));
  expect(cancelSlot).toHaveProp("className", expect.stringMatching(/(^| )justify-start( |$)/));
  expect(useSlot).toHaveProp("className", expect.stringMatching(/(^| )flex-1( |$)/));
  expect(useSlot).toHaveProp("className", expect.stringMatching(/(^| )justify-end( |$)/));
});

test("large text stops growing before the title and its two buttons cover each other", async () => {
  await renderWithI18n(<PhotoCropModal photo={photo} shape="round" onCancel={jest.fn()} onUse={jest.fn()} />);
  for (const words of ["Cancel", "Move and scale", "Use"]) {
    expect(screen.getByText(words)).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
  }
});
