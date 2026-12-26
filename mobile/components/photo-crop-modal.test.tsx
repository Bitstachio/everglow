import type { ComponentProps } from "react";
import { Dimensions } from "react-native";
import { screen } from "@testing-library/react-native";
import { renderWithI18n } from "@/testing/render";
import type { PhotoCropper as PhotoCropperType } from "./photo-cropper";
import { PhotoCropModal, ROUND_CROP_RADIUS } from "./photo-crop-modal";

const mockPhotoCropper = jest.fn<void, [ComponentProps<typeof PhotoCropperType>]>();

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock("react-native-gesture-handler", () => {
  const { View } = jest.requireActual("react-native");
  return { GestureHandlerRootView: View };
});

jest.mock("@/components/photo-cropper", () => {
  const { View } = jest.requireActual("react-native");
  return {
    PhotoCropper: (props: ComponentProps<typeof PhotoCropperType>) => {
      mockPhotoCropper(props);
      return <View testID="photo-cropper" />;
    },
  };
});

const photo = { uri: "file:///photo.jpg", width: 1200, height: 1200 };
const usualWindow = Dimensions.get("window");

const setScreenWidth = (width: number) => Dimensions.set({ window: { ...usualWindow, width } });

afterEach(() => {
  Dimensions.set({ window: usualWindow });
  mockPhotoCropper.mockClear();
});

test("caps the round crop diameter to the available frame width on narrow screens", async () => {
  setScreenWidth(320);
  await renderWithI18n(<PhotoCropModal photo={photo} shape="round" onCancel={jest.fn()} onUse={jest.fn()} />);
  expect(mockPhotoCropper).toHaveBeenCalledWith(
    expect.objectContaining({
      round: true,
      window: { width: 280, height: 280 },
    }),
  );
});

test("uses the full round crop diameter when the screen is wide enough", async () => {
  setScreenWidth(390);
  await renderWithI18n(<PhotoCropModal photo={photo} shape="round" onCancel={jest.fn()} onUse={jest.fn()} />);
  const fullDiameter = 2 * ROUND_CROP_RADIUS;
  expect(mockPhotoCropper).toHaveBeenCalledWith(
    expect.objectContaining({
      round: true,
      window: { width: fullDiameter, height: fullDiameter },
    }),
  );
});

test("uses a minimum height with vertical padding for the top header bar", async () => {
  setScreenWidth(390);
  await renderWithI18n(<PhotoCropModal photo={photo} shape="round" onCancel={jest.fn()} onUse={jest.fn()} />);
  const headerBar = screen.getByText("Move and scale").parent;
  expect(headerBar).toHaveProp("className", expect.stringMatching(/(^| )min-h-14( |$)/));
  expect(headerBar).toHaveProp("className", expect.stringMatching(/(^| )py-1\.5( |$)/));
  expect(headerBar).not.toHaveProp("className", expect.stringMatching(/(^| )h-/));
});

test("balances the cancel and use action slots so the crop title stays centered", async () => {
  setScreenWidth(390);
  await renderWithI18n(<PhotoCropModal photo={photo} shape="round" onCancel={jest.fn()} onUse={jest.fn()} />);
  const cancelSlot = screen.getByRole("button", { name: "Cancel" }).parent;
  const useSlot = screen.getByRole("button", { name: "Use" }).parent;
  expect(cancelSlot).toHaveProp("className", expect.stringMatching(/(^| )flex-1( |$)/));
  expect(cancelSlot).toHaveProp("className", expect.stringMatching(/(^| )justify-start( |$)/));
  expect(useSlot).toHaveProp("className", expect.stringMatching(/(^| )flex-1( |$)/));
  expect(useSlot).toHaveProp("className", expect.stringMatching(/(^| )justify-end( |$)/));
});
