import "@/features/events/testing/native-mocks";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";
import { getByGestureTestId } from "react-native-gesture-handler/jest-utils";
import type { PhotoCropper as PhotoCropperType } from "./photo-cropper";

const { PhotoCropper } = jest.requireActual<{ PhotoCropper: typeof PhotoCropperType }>("./photo-cropper");

type Handlers = Record<"onStart" | "onUpdate" | "onEnd", (event: object) => void>;
const handlers = (id: string) => (getByGestureTestId(id) as unknown as { handlers: Handlers }).handlers;

const onChange = jest.fn<void, Parameters<ComponentProps<typeof PhotoCropperType>["onChange"]>>();

/** A square window on a photo twice as wide and high, so there is room to move both ways. */
const renderCropper = async () => {
  await render(
    <PhotoCropper
      uri="file:///photo.jpg"
      photo={{ width: 2000, height: 2000 }}
      window={{ width: 300, height: 300 }}
      onChange={onChange}
    />,
  );
  await fireEvent(screen.root!, "layout", { nativeEvent: { layout: { width: 400, height: 800 } } });
  onChange.mockClear();
};
const lastTransform = () => onChange.mock.calls.at(-1)?.[1];

test("a second finger landing in the middle of a drag doesn't make the photo jump", async () => {
  await renderCropper();
  const pan = handlers("crop-pan");
  const pinch = handlers("crop-pinch");

  await act(async () => {
    pan.onStart({});
    pan.onUpdate({ translationX: 60, translationY: 40 });
    pinch.onStart({});
    pinch.onUpdate({ scale: 1 });
    // The finger has not moved since.
    pan.onUpdate({ translationX: 60, translationY: 40 });
    pan.onEnd({});
  });

  expect(lastTransform()).toEqual({ scale: 1, x: 60, y: 40 });
});

test("a drag that starts while pinching leaves the scale alone", async () => {
  await renderCropper();
  const pan = handlers("crop-pan");
  const pinch = handlers("crop-pinch");

  await act(async () => {
    pinch.onStart({});
    pinch.onUpdate({ scale: 2 });
    pan.onStart({});
    pan.onUpdate({ translationX: 10, translationY: 0 });
    pinch.onUpdate({ scale: 2 });
    pinch.onEnd({});
  });

  expect(lastTransform()).toEqual({ scale: 2, x: 10, y: 0 });
});
