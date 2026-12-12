import { fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { Circled } from "./circled";

const mockRing = jest.fn();

jest.mock("./grease-pencil", () => ({
  GreasePencil: (props: unknown) => {
    mockRing(props);
    return null;
  },
}));

const layout = (width: number, height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width, height } } });

/** The box `Circled` measures: the parent of the child. */
const measuredBox = () => screen.getByText("3 days left").parent!;

beforeEach(() => mockRing.mockReset());

test("waits for the child's size, then rings it with the margin on every side", async () => {
  await render(
    <Circled seed={11}>
      <Text>3 days left</Text>
    </Circled>,
  );
  expect(screen.queryByTestId("circled-ring")).toBeNull();

  await fireEvent(measuredBox(), "layout", layout(80.4, 19.6));

  const ring = screen.getByTestId("circled-ring");
  expect(ring).toHaveStyle({ left: -12, top: -12 });
  // The ring draws over the child; presses must still reach the shutter underneath.
  expect(ring).toHaveProp("pointerEvents", "none");
  expect(mockRing).toHaveBeenLastCalledWith(
    expect.objectContaining({ mark: "ring", width: 104, height: 44, seed: 11, drawOn: true }),
  );
});

test("takes a margin across and one above and below, and lifts the ring", async () => {
  await render(
    <Circled margin={{ x: 24, y: 16 }} lift={6} strokeWidth={2.5}>
      <Text>3 days left</Text>
    </Circled>,
  );
  await fireEvent(measuredBox(), "layout", layout(80, 20));

  expect(screen.getByTestId("circled-ring")).toHaveStyle({ left: -24, top: -22 });
  expect(mockRing).toHaveBeenLastCalledWith(expect.objectContaining({ width: 128, height: 52, strokeWidth: 2.5 }));
});

test("off, the child stands alone", async () => {
  await render(
    <Circled circled={false}>
      <Text>3 days left</Text>
    </Circled>,
  );
  await fireEvent(measuredBox(), "layout", layout(80, 20));

  expect(screen.getByText("3 days left")).toBeOnTheScreen();
  expect(screen.queryByTestId("circled-ring")).toBeNull();
  expect(mockRing).not.toHaveBeenCalled();
});
