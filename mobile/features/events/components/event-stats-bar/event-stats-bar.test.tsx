import { fireEvent, render, screen, userEvent, within } from "@testing-library/react-native";
import { View } from "react-native";
import { buildParticipant } from "../../testing/fixtures";
import { facesWidth } from "../event-faces";
import { EventStatsBar } from "./event-stats-bar";

type BarProps = { count: number; onPeople?: () => void; circleTime?: boolean; circleStock?: boolean };

const Bar = ({ count, ...props }: BarProps) => (
  <EventStatsBar
    stock="840 MB / 3 GB"
    time="26 days left"
    people={Array.from({ length: Math.min(count, 5) }, (_, i) => buildParticipant({ userId: `user-${i}` }))}
    count={count}
    peopleLabel={`${count} people in the event`}
    {...props}
  />
);

const PADDING = 17.5;
const LEAST = 16;

type Sizes = { screen: number; stock: number; time: number; count: number };

/**
 * The places a phone's layout gives the storage and the time, from how wide
 * they are. Jest lays nothing out, so these tests check what the band does
 * with such places, not the places themselves.
 */
const layOut = ({ screen: width, stock, time, count }: Sizes) => {
  const end = width - PADDING;
  const isUnder = PADDING + stock + LEAST + time + LEAST + facesWidth(count, 2) > end;
  const timeLeft = isUnder ? PADDING : PADDING + stock + LEAST;
  const rects = {
    stock: { left: PADDING, right: PADDING + stock, width: stock, top: 0, bottom: 16 },
    time: { left: timeLeft, right: timeLeft + time, width: time, top: isUnder ? 24 : 0, bottom: isUnder ? 40 : 16 },
    texts: { right: end - facesWidth(count, 2) - LEAST },
  };
  const spy = jest.spyOn(View.prototype, "getBoundingClientRect");
  spy.mockImplementation(() => {
    const part = spy.mock.contexts.at(-1)?.props.testID?.replace("event-stats-", "");
    return rects[part as keyof typeof rects] as DOMRect;
  });
  return { timeLeft, stockEnd: rects.stock.right, end };
};

const shiftOfTime = (): number => screen.getByTestId("event-stats-time-text").props.style.transform[0].translateX;

const hidden = { includeHiddenElements: true };
const drawnFaces = () => ({
  faces: screen.queryAllByTestId("event-face", hidden).length,
  more: screen.queryByText(/^\+\d+$/, hidden) !== null,
});

afterEach(() => jest.restoreAllMocks());

describe("where the time stands", () => {
  test("in the middle of the screen, however wide the storage and the faces are", async () => {
    const { timeLeft } = layOut({ screen: 393, stock: 101.4, time: 93.6, count: 1 });
    await render(<Bar count={1} />);
    expect(timeLeft + shiftOfTime() + 93.6 / 2).toBeCloseTo(393 / 2);
  });

  test("in the middle of the free space when the screen's middle is too close to the storage", async () => {
    const { timeLeft, stockEnd, end } = layOut({ screen: 320, stock: 101.4, time: 93.6, count: 1 });
    await render(<Bar count={1} />);
    const left = timeLeft + shiftOfTime();
    const before = left - stockEnd;
    expect(before).toBeGreaterThan(LEAST);
    expect(before).toBeCloseTo(end - facesWidth(1, 4) - left - 93.6);
  });

  test("right under the storage when it is on a line of its own, also with a ring", async () => {
    layOut({ screen: 320, stock: 137, time: 140, count: 5 });
    await render(<Bar count={5} circleTime />);
    const { paddingHorizontal } = screen.getByTestId("event-stats-time").props.style;
    expect(paddingHorizontal).toBeGreaterThan(0);
    expect(shiftOfTime()).toBe(-paddingHorizontal);
  });
});

describe("how many faces there are", () => {
  test.each<[string, Sizes, number, boolean]>([
    ["three on a common phone", { screen: 393, stock: 101.4, time: 93.6, count: 30 }, 3, true],
    ["two where the third misses by a little", { screen: 360, stock: 101.4, time: 107.6, count: 30 }, 2, true],
    ["one on the smallest phone", { screen: 320, stock: 101.4, time: 93.6, count: 30 }, 1, true],
    ["all four without a count while they fit", { screen: 360, stock: 101.4, time: 93.6, count: 4 }, 4, false],
    ["both of two people, whatever the room", { screen: 320, stock: 203, time: 187, count: 2 }, 2, false],
    ["as many as fit beside two lines", { screen: 360, stock: 137, time: 140, count: 30 }, 3, true],
    ["one beside two long lines", { screen: 360, stock: 240, time: 187, count: 30 }, 1, true],
  ])("%s", async (_, sizes, faces, more) => {
    layOut(sizes);
    await render(<Bar count={sizes.count} />);
    expect(drawnFaces()).toEqual({ faces, more });
  });

  test("the choice follows the room, not what was drawn before", async () => {
    const roomy = { screen: 360, stock: 101.4, time: 93.6, count: 30 };
    const tight = { ...roomy, time: 107.6 };
    layOut(roomy);
    await render(<Bar count={30} />);
    expect(drawnFaces().faces).toBe(3);

    for (const [sizes, faces] of [
      [tight, 2],
      [tight, 2],
      [roomy, 3],
      [roomy, 3],
    ] as const) {
      layOut(sizes);
      await fireEvent(screen.getByTestId("event-stats-stock"), "layout");
      expect(drawnFaces().faces).toBe(faces);
    }
  });
});

// Phones round what they draw to whole pixels. If the faces took part in the layout that decides how many there
// are, a count half a point wider than calculated could change the band back and forth without end.
test("the texts are laid out the same however many faces are drawn", async () => {
  const styles = [];
  for (const [screenWidth, faces] of [
    [393, 3],
    [320, 1],
  ] as const) {
    layOut({ screen: screenWidth, stock: 101.4, time: 93.6, count: 30 });
    await render(<Bar count={30} />);
    expect(drawnFaces().faces).toBe(faces);
    expect(screen.getByTestId("event-stats-people")).toHaveProp("className", expect.stringMatching(/\babsolute\b/));
    styles.push(screen.getByTestId("event-stats-texts").props.style);
    await screen.unmount();
  }
  expect(styles[1]).toEqual(styles[0]);
  expect(styles[0]).toMatchObject({ marginRight: LEAST + facesWidth(30, 2) });
});

// Android can leave out of a screen reader's reach what lies outside a parent.
test.each([undefined, jest.fn()])("the people are in the band itself, as wide as their faces", async (onPeople) => {
  layOut({ screen: 393, stock: 101.4, time: 93.6, count: 30 });
  await render(<Bar count={30} onPeople={onPeople} />);
  const people = screen.getByLabelText("30 people in the event");
  expect(people.parent).toBe(screen.getByTestId("event-stats-texts").parent);
  expect(people.props.style).toMatchObject({ width: facesWidth(30, 4) });
});

test("only the storage and the time share lines, and the faces stay beside them", async () => {
  await render(<Bar count={30} />);
  const people = screen.getByTestId("event-stats-people");
  const texts = within(screen.getByTestId("event-stats-texts"));

  expect(screen.getByTestId("event-stats-texts")).toHaveProp("className", expect.stringMatching(/\bflex-wrap\b/));
  expect(texts.getByTestId("event-stats-stock")).toBeOnTheScreen();
  expect(texts.getByTestId("event-stats-time")).toBeOnTheScreen();
  expect(texts.queryByTestId("event-stats-people")).toBeNull();
  expect(people.parent).toHaveProp("className", expect.not.stringMatching(/\bflex-wrap\b/));
  expect(people.parent).toHaveProp("className", expect.stringMatching(/\bitems-center\b/));
});

test("no text is cut", async () => {
  await render(<Bar count={30} />);
  expect(screen.getByText("840 MB / 3 GB")).not.toHaveProp("numberOfLines");
  expect(screen.getByText("26 days left")).not.toHaveProp("numberOfLines");
});

test("fewer faces keep the full count for a screen reader and the same room for a finger", async () => {
  const onPeople = jest.fn();
  layOut({ screen: 320, stock: 101.4, time: 93.6, count: 30 });
  await render(<Bar count={30} onPeople={onPeople} />);
  const people = screen.getByRole("button", { name: "30 people in the event" });

  const { left, right } = people.props.hitSlop;
  expect(left + facesWidth(30, 2) + right).toBeGreaterThanOrEqual(facesWidth(30, 4) + 24);

  await userEvent.setup().press(people);
  expect(onPeople).toHaveBeenCalledTimes(1);
});

test("without anything to open, the people are no button", async () => {
  await render(<Bar count={30} />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByLabelText("30 people in the event")).toBeOnTheScreen();
});
