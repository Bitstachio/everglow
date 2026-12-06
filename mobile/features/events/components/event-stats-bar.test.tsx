import { render, screen } from "@testing-library/react-native";
import { EventStatsBar } from "./event-stats-bar";

test("time left reads as body text, while storage and people stay edge print", async () => {
  await render(<EventStatsBar stock="1.2 / 3 GB" time="3 days left" people="12 people ›" peopleLabel="12 people" />);

  expect(screen.getByText("3 days left")).toHaveProp("className", expect.stringContaining("text-body"));
  expect(screen.getByText("1.2 / 3 GB")).not.toHaveProp("className", expect.stringContaining("text-body"));
  expect(screen.getByText("12 people ›")).not.toHaveProp("className", expect.stringContaining("text-body"));
});
