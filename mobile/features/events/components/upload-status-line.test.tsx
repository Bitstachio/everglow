import { render, screen, userEvent } from "@testing-library/react-native";
import { UploadStatusLine } from "./upload-status-line";

test("says how the uploads are doing in body text, and opens the queue", async () => {
  const onPress = jest.fn();
  await render(
    <UploadStatusLine
      text="1 didn’t take · offline"
      action={{ title: "See all", accessibilityLabel: "See all uploads", onPress }}
      needsAttention
    />,
  );

  expect(screen.getByText("1 didn’t take · offline")).toHaveProp("className", expect.stringContaining("text-body"));
  expect(screen.getByTestId("uploads-need-attention", { includeHiddenElements: true })).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "See all uploads" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});
