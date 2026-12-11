import { fireEvent, render, screen } from "@testing-library/react-native";
import { CrossedStrip } from "./crossed-strip";

test("draws four blank frames, crossed out once it knows its size, hidden from assistive tech", async () => {
  await render(<CrossedStrip />);
  const strip = screen.getByTestId("crossed-strip");
  await fireEvent(strip, "layout", { nativeEvent: { layout: { width: 350, height: 90 } } });
  expect(screen.getAllByText(/^[1-4]$/, { includeHiddenElements: true })).toHaveLength(4);
  expect(screen.queryByText("1")).not.toBeOnTheScreen();
});
