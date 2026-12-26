import { render, screen } from "@testing-library/react-native";
import { Notice, NoticeStrip } from "./notice";

jest.mock("react-native-worklets", () => jest.requireActual("react-native-worklets/src/mock"));

test("announces the message politely in NoticeStrip", async () => {
  await render(<NoticeStrip message="Saved" />);

  const text = screen.getByText("Saved");
  expect(text).toBeOnTheScreen();
  expect(text).toHaveProp("accessibilityLiveRegion", "polite");
});

test("forwards the bottom positioning style on Notice", async () => {
  await render(<Notice message="Grace Hopper is blocked" style={{ bottom: 72 }} />);

  const text = screen.getByText("Grace Hopper is blocked");
  expect(text).toBeOnTheScreen();
  expect(text.parent?.parent).toHaveStyle({ bottom: 72 });
});
