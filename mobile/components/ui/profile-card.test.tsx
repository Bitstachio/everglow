import { colorTokens } from "@/theme/tokens";
import { render, screen } from "@testing-library/react-native";
import { ProfileCard } from "./profile-card";

test("reads as one summary of the account", async () => {
  await render(
    <ProfileCard
      title="Joined Oct 2026"
      fields={[{ label: "Name", value: "Maya Chen" }]}
      accessibilityLabel="Maya Chen, @maya.chen"
    />,
  );
  expect(screen.getByLabelText("Maya Chen, @maya.chen")).toBeOnTheScreen();
  expect(screen.getByText("Joined Oct 2026")).toBeOnTheScreen();
});

test("marks the empty photo spot when there is no photo yet", async () => {
  await render(
    <ProfileCard
      title="Joined Oct 2026"
      fields={[{ label: "Name", value: "Maya" }]}
      accessibilityLabel="Maya, @maya"
    />,
  );
  expect(screen.getByText("Maya", { includeHiddenElements: true })).toBeOnTheScreen();
});

test("caches the photo by its key, since the presigned URL changes on every fetch", async () => {
  const uri = "https://bucket.example.com/avatars/u1/a.jpg?X-Amz-Signature=abc";
  await render(
    <ProfileCard
      title="Joined Oct 2026"
      photoUri={uri}
      photoCacheKey="avatar:u1:a"
      fields={[{ label: "Name", value: "Maya" }]}
      accessibilityLabel="Maya, @maya"
    />,
  );
  const photo = screen.getByTestId("profile-card-photo", { includeHiddenElements: true });
  expect(JSON.stringify(photo.props.source)).toContain('"cacheKey":"avatar:u1:a"');
});

test("uses paper ink for the photo spinner so it stays visible on the paper slot", async () => {
  await render(
    <ProfileCard
      title="Joined Oct 2026"
      photoBusyLabel="Saving photo"
      onPressPhoto={jest.fn()}
      photoAccessibilityLabel="Change photo"
      fields={[{ label: "Name", value: "Maya" }]}
      accessibilityLabel="Maya, @maya"
    />,
  );
  expect(screen.getByLabelText("Saving photo")).toHaveProp("color", colorTokens.paperInk2);
});
