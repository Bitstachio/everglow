import { render, screen } from "@testing-library/react-native";
import { UploadStatusLine } from "./upload-status-line";

test("a longer line takes a second row on a small phone, where one row cut its last word", async () => {
  await render(
    <UploadStatusLine
      text="2 didn’t upload · no space"
      action={{ title: "Uploads ›", accessibilityLabel: "Uploads", onPress: jest.fn() }}
      needsAttention
    />,
  );

  expect(screen.getByText("2 didn’t upload · no space")).toHaveProp("numberOfLines", 2);
});
