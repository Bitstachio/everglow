import { render, screen } from "@testing-library/react-native";
import { WelcomePhotos } from "./welcome-photos";

test("the photos are decoration: hidden from assistive tech and from touches", async () => {
  await render(<WelcomePhotos />);
  expect(screen.queryByTestId("welcome-photos")).not.toBeOnTheScreen();
  const photos = screen.getByTestId("welcome-photos", { includeHiddenElements: true });
  expect(photos.props.accessibilityElementsHidden).toBe(true);
  expect(photos.props.importantForAccessibility).toBe("no-hide-descendants");
  expect(photos.props.pointerEvents).toBe("none");
});
