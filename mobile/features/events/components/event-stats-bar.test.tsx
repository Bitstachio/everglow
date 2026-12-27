import { render, screen, userEvent } from "@testing-library/react-native";
import { Text } from "react-native";
import { EventStatsBar } from "./event-stats-bar";

const renderBar = (onPeople?: () => void) =>
  render(
    <EventStatsBar
      stock="840 MB / 3 GB"
      time="26 days left"
      people={<Text>+139</Text>}
      peopleLabel="142 people in the event"
      onPeople={onPeople}
    />,
  );

test("keeps horizontal breathing room and wraps stat clusters when the row runs out of space", async () => {
  const onPeople = jest.fn();
  await renderBar(onPeople);

  const stock = screen.getByText("840 MB / 3 GB");
  const time = screen.getByText("26 days left");
  const people = screen.getByRole("button", { name: "142 people in the event" });
  const row = people.parent;

  expect(row).toHaveProp("className", expect.stringMatching(/\bflex-row\b/));
  expect(row).toHaveProp("className", expect.stringMatching(/\bjustify-between\b/));
  expect(row).toHaveProp("className", expect.stringMatching(/\bflex-wrap\b/));
  expect(row).toHaveProp("className", expect.stringMatching(/\bgap-x-3\b/));
  expect(row).toHaveProp("className", expect.stringMatching(/\bgap-y-2\b/));

  expect(stock.parent).toHaveProp("className", expect.stringMatching(/\bshrink-0\b/));
  expect(stock.parent).toHaveProp("className", expect.stringMatching(/\bmax-w-full\b/));
  expect(time.parent).toHaveProp("className", expect.stringMatching(/\bshrink-0\b/));
  expect(time.parent).toHaveProp("className", expect.stringMatching(/\bmax-w-full\b/));
  expect(people).toHaveProp("className", expect.stringMatching(/\bshrink-0\b/));

  expect(stock).not.toHaveProp("numberOfLines");
  expect(time).not.toHaveProp("numberOfLines");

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
