import { MaxTextScale } from "@/constants/text-scale";
import { renderInSheet } from "@/testing/render-in-sheet";
import { render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { DialogCard } from "./dialog-card";

test("titles the slip as a header and keeps its actions", async () => {
  await render(
    <DialogCard
      edge="Photo 144"
      title="Delete it for everyone?"
      body="This can’t be undone."
      actions={<Text>Delete</Text>}
    />,
  );
  expect(screen.getByRole("header", { name: "Delete it for everyone?" })).toBeOnTheScreen();
  expect(screen.getByText("This can’t be undone.")).toBeOnTheScreen();
  expect(screen.getByText("Delete")).toBeOnTheScreen();
});

test("in a sheet, the actions stay in view and the words scroll", async () => {
  const { body, footer } = await renderInSheet(
    <DialogCard title="Delete it for everyone?" body="This can’t be undone." actions={<Text>Delete</Text>} />,
  );
  expect(footer.getByText("Delete")).toBeOnTheScreen();
  expect(body.getByText("This can’t be undone.")).toBeOnTheScreen();
  expect(body.queryByText("Delete")).toBeNull();
});

test("the small line stays small with large text, and the question grows with it", async () => {
  await render(<DialogCard edge="Leave Sofia & Jonas’ wedding" title="What about your photos?" actions={null} />);
  expect(screen.getByText("Leave Sofia & Jonas’ wedding")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.dialogEdge);
  expect(screen.getByRole("header")).not.toHaveProp("maxFontSizeMultiplier", expect.any(Number));
});
