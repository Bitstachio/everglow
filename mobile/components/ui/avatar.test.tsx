import { fireEvent, render, screen } from "@testing-library/react-native";
import { Avatar, DeletedAvatar, getAvatarCacheKey, getInitial } from "./avatar";

// The avatar is decorative, so it is hidden from accessibility queries by default.
const hidden = { includeHiddenElements: true };

const signedUrl = (signature: string) =>
  `https://bucket.example.com/avatars/user-1/upload-1?X-Amz-Signature=${signature}&X-Amz-Expires=900`;

test("shows the image when the user has an avatar", async () => {
  await render(<Avatar userId="user-1" name="Ada" uri={signedUrl("a")} />);
  expect(screen.getByTestId("avatar-image", hidden)).toBeOnTheScreen();
  expect(screen.queryByText("A", hidden)).toBeNull();
});

test("falls back to the initial when there is no avatar", async () => {
  await render(<Avatar userId="user-1" name=" ada" uri={null} />);
  expect(screen.queryByTestId("avatar-image", hidden)).toBeNull();
  expect(screen.getByText("A", hidden)).toBeOnTheScreen();
});

test.each(["caption", "face", "md", "header", "lg", "fill"] as const)(
  "the initial stays inside a %s portrait with large text",
  async (size) => {
    await render(<Avatar userId="user-1" name="Ada" uri={null} size={size} />);
    expect(screen.getByText("A", hidden)).toHaveProp("allowFontScaling", false);
  },
);

test("falls back to the initial when the image fails to load", async () => {
  await render(<Avatar userId="user-1" name="Ada" uri={signedUrl("a")} />);
  await fireEvent(screen.getByTestId("avatar-image", hidden), "error", { nativeEvent: { error: "expired" } });
  expect(screen.getByText("A", hidden)).toBeOnTheScreen();
});

test("a new link to the same picture isn't loaded until the first one fails", async () => {
  const shown = () => screen.getByTestId("avatar-image", hidden).props.source[0].uri;
  const view = await render(<Avatar userId="user-1" name="Ada" uri={signedUrl("a")} />);
  await view.rerender(<Avatar userId="user-1" name="Ada" uri={signedUrl("b")} />);
  expect(shown()).toBe(signedUrl("a"));

  await fireEvent(screen.getByTestId("avatar-image", hidden), "error", { nativeEvent: { error: "expired" } });
  expect(shown()).toBe(signedUrl("b"));

  // Another picture has another name, so it shows at once.
  const another = signedUrl("c").replace("upload-1", "upload-2");
  await view.rerender(<Avatar userId="user-1" name="Ada" uri={another} />);
  expect(shown()).toBe(another);
});

test("a deleted account gets the one ghost portrait, never an image or an initial", async () => {
  await render(<DeletedAvatar size="caption" />);
  expect(screen.getByTestId("deleted-avatar", hidden)).toBeOnTheScreen();
  expect(screen.queryByTestId("avatar-image", hidden)).toBeNull();
  expect(screen.queryByText(/./, hidden)).toBeNull();
});

test("uses a placeholder initial when the name is empty", () => {
  expect(getInitial("  ")).toBe("E");
  expect(getInitial(undefined)).toBe("E");
});

test("caches by user and object, not by the signed URL", () => {
  expect(getAvatarCacheKey("user-1", signedUrl("a"))).toBe(getAvatarCacheKey("user-1", signedUrl("b")));
  expect(getAvatarCacheKey("user-1", signedUrl("a"))).not.toBe(
    getAvatarCacheKey("user-1", "https://bucket.example.com/avatars/user-1/upload-2?X-Amz-Signature=a"),
  );
});
