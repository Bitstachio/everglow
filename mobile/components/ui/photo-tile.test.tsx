import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { missingPicture } from "@/testing/picture-errors";
import { PhotoTile } from "./photo-tile";

test("opens on press and keeps the accessibility label without a visible frame number", async () => {
  const onPress = jest.fn();
  await render(<PhotoTile number={144} accessibilityLabel="Photo 144 by Leila" onPress={onPress} />);
  expect(screen.queryByText(/144/, { includeHiddenElements: true })).toBeNull();
  await fireEvent.press(screen.getByLabelText("Photo 144 by Leila"));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("marks a frame that didn't make it with the warning icon, hidden from screen readers", async () => {
  await render(<PhotoTile number={150} crossed accessibilityLabel="Photo 150, didn't upload" />);
  expect(screen.queryByTestId("photo-upload-error")).toBeNull();
  expect(screen.getByTestId("photo-upload-error", { includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.queryByText("!", { includeHiddenElements: true })).toBeNull();
});

test("shows the photo when its thumbnail is missing, and reports it ready", async () => {
  const onPreviewReady = jest.fn();
  const fallback = { uri: "https://bucket/photo.jpg", cacheKey: "photo:1:original" };
  await render(
    <PhotoTile
      uri="https://bucket/thumb.webp"
      cacheKey="photo:1:thumbnail"
      fallback={fallback}
      mayBeLate={false}
      onPreviewReady={onPreviewReady}
      number={7}
      accessibilityLabel="Photo 7, by Leila"
    />,
  );
  // An older photo's thumbnail is tried once more before the photo stands in.
  jest.useFakeTimers();
  try {
    await fireEvent(screen.getByTestId("photo-tile-photo"), "error", missingPicture());
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    await fireEvent(screen.getByTestId("photo-tile-photo"), "error", missingPicture());
  } finally {
    jest.useRealTimers();
  }
  expect(screen.getByTestId("photo-tile-photo").props.source).toEqual([fallback]);
  await fireEvent(screen.getByTestId("photo-tile-photo"), "display");
  expect(onPreviewReady).toHaveBeenCalledTimes(1);
});

test("reports the selected state", async () => {
  await render(<PhotoTile number={145} selected accessibilityLabel="Photo 145" />);
  expect(screen.getByLabelText("Photo 145")).toBeSelected();
});

test("sharpens from a warm blur as the upload progresses", async () => {
  await render(<PhotoTile uri="file://photo.jpg" number={150} uploadProgress={0.25} accessibilityLabel="Photo 150" />);
  expect(screen.getByTestId("photo-uploading")).toHaveStyle({ opacity: 0.55 * 0.75 });

  await render(<PhotoTile uri="file://photo.jpg" number={150} uploadProgress={1} accessibilityLabel="Photo 150" />);
  expect(screen.queryByTestId("photo-uploading")).toBeNull();
});

test("darkens a photo that didn't make it", async () => {
  await render(
    <PhotoTile uri="file://photo.jpg" number={150} crossed uploadProgress={0} accessibilityLabel="Photo 150" />,
  );
  expect(screen.getByTestId("photo-crossed")).toBeOnTheScreen();
  expect(screen.queryByTestId("photo-uploading")).toBeNull();
});
