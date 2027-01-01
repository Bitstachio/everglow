import { goBack, openOver, renderRoutes } from "@/testing/render-routes";
import { act, fireEvent, screen, userEvent } from "@testing-library/react-native";
import { getByGestureTestId } from "react-native-gesture-handler/jest-utils";
import { PhotoCropModal } from "./photo-crop-modal";

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("react-native-worklets", () => jest.requireActual("react-native-worklets/src/mock"));

const photo = { uri: "file:///photo.jpg", width: 2000, height: 2000 };
const onUse = jest.fn();
const CropPage = () => <PhotoCropModal photo={photo} shape="round" onCancel={jest.fn()} onUse={onUse} />;
const Blank = () => null;

type Pan = { handlers: Record<"onStart" | "onUpdate" | "onEnd", (event: object) => void> };
const layOut = () =>
  fireEvent(screen.getByTestId("photo-cropper"), "layout", { nativeEvent: { layout: { width: 400, height: 800 } } });
const use = async () => {
  await userEvent.setup().press(screen.getByRole("button", { name: "Use" }));
  return onUse.mock.lastCall?.[0];
};

test("a framed photo is where it was after a page was open over it", async () => {
  await renderRoutes({ index: CropPage, other: Blank }, "/");
  await layOut();
  const middle = await use();
  const { handlers } = getByGestureTestId("crop-pan") as unknown as Pan;
  await act(async () => {
    handlers.onStart({});
    handlers.onUpdate({ translationX: 40, translationY: -30 });
    handlers.onEnd({});
  });
  const framed = await use();
  expect(framed).not.toEqual(middle);

  await openOver("/other");
  expect(screen.queryByTestId("photo-cropper", { includeHiddenElements: true })).toBeNull();
  await goBack();
  await layOut();
  expect(await use()).toEqual(framed);
});
