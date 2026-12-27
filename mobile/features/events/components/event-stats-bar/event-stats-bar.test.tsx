import { render, screen, userEvent } from "@testing-library/react-native";
import { Text, View } from "react-native";
import { EventStatsBar } from "./event-stats-bar";

type BarProps = { onPeople?: () => void; circleTime?: boolean; circleStock?: boolean };

const renderBar = (props: BarProps = {}) =>
  render(
    <EventStatsBar
      stock="840 MB / 3 GB"
      time="26 days left"
      people={<Text>+139</Text>}
      peopleLabel="142 people in the event"
      {...props}
    />,
  );

/** Where the phone's layout put each part, before the time is moved: left edge and width. */
type Placed = { stock: [number, number]; time: [number, number]; people: [number, number] };

const placeParts = (placed: Placed) => {
  const spy = jest.spyOn(View.prototype, "getBoundingClientRect");
  spy.mockImplementation(() => {
    const part = spy.mock.contexts.at(-1)?.props.testID?.replace("event-stats-", "");
    const [left, width] = placed[part as keyof Placed];
    return { left, width, right: left + width } as DOMRect;
  });
};

/** The middle of the time on the screen. */
const middleOfTime = ({ time: [left, width] }: Placed) => {
  const [{ translateX }] = screen.getByTestId("event-stats-time").props.style.transform;
  return left + width / 2 + translateX;
};

afterEach(() => jest.restoreAllMocks());

// Jest lays nothing out: these check where the time goes from given places, not the places themselves.
describe("where the time stands on a 390 wide screen", () => {
  test.each<[string, Placed]>([
    ["one person", { stock: [17.5, 101], time: [184.25, 94], people: [344, 28.5] }],
    ["faces wider than the storage", { stock: [17.5, 47], time: [130.5, 70], people: [266.5, 106] }],
  ])("the time is in the middle of the screen with %s", async (_, placed) => {
    placeParts(placed);
    await renderBar();
    expect(middleOfTime(placed)).toBeCloseTo(195);
  });

  test("the time keeps its distance from the storage when the middle is too close to it", async () => {
    // 20 points on both sides of the time.
    const placed: Placed = { stock: [17.5, 160], time: [197.5, 126.5], people: [344, 28.5] };
    placeParts(placed);
    await renderBar();
    expect(middleOfTime(placed) - 126.5 / 2 - 177.5).toBeCloseTo(12);
  });

  test("the time stays in its place when the faces are on a second line", async () => {
    const placed: Placed = { stock: [17.5, 160], time: [212.5, 160], people: [17.5, 106] };
    placeParts(placed);
    await renderBar();
    expect(middleOfTime(placed)).toBeCloseTo(292.5);
  });
});

test("keeps horizontal breathing room and wraps stat clusters when the row runs out of space", async () => {
  const onPeople = jest.fn();
  await renderBar({ onPeople });

  const stock = screen.getByTestId("event-stats-stock");
  const time = screen.getByTestId("event-stats-time");
  const people = screen.getByRole("button", { name: "142 people in the event" });
  const row = people.parent;

  expect(row).toHaveProp("className", expect.stringMatching(/\bflex-row\b/));
  expect(row).toHaveProp("className", expect.stringMatching(/\bjustify-between\b/));
  expect(row).toHaveProp("className", expect.stringMatching(/\bflex-wrap\b/));
  expect(row).toHaveProp("className", expect.stringMatching(/\bgap-x-3\b/));
  expect(row).toHaveProp("className", expect.stringMatching(/\bgap-y-2\b/));

  expect(stock).toHaveProp("className", expect.stringMatching(/\bshrink-0\b/));
  expect(stock).toHaveProp("className", expect.stringMatching(/\bmax-w-full\b/));
  expect(time).toHaveProp("className", expect.stringMatching(/\bshrink-0\b/));
  expect(time).toHaveProp("className", expect.stringMatching(/\bmax-w-full\b/));
  expect(people).toHaveProp("className", expect.stringMatching(/\bshrink-0\b/));

  expect(screen.getByText("840 MB / 3 GB")).not.toHaveProp("numberOfLines");
  expect(screen.getByText("26 days left")).not.toHaveProp("numberOfLines");

  await userEvent.setup().press(people);
  expect(onPeople).toHaveBeenCalledTimes(1);
});

test("keeps the people cluster intact when it is not interactive", async () => {
  await renderBar();

  expect(screen.queryByRole("button", { name: "142 people in the event" })).not.toBeOnTheScreen();
  expect(screen.getByLabelText("142 people in the event")).toHaveProp(
    "className",
    expect.stringMatching(/\bshrink-0\b/),
  );
});

test("a circled value has room for its ring", async () => {
  await renderBar({ circleTime: true, circleStock: true });

  expect(screen.getByTestId("event-stats-time")).toHaveProp("className", expect.stringMatching(/\bpx-2 py-1\.5\b/));
  expect(screen.getByTestId("event-stats-stock")).toHaveProp("className", expect.stringMatching(/\bpy-1\.5 pr-4\b/));
});
