import { fireEvent, render, screen } from "@testing-library/react-native";
import { DurationChoice } from "./duration-choice";

const options = [
  { days: 3, name: "Weekend", accessibilityLabel: "Weekend, 3 days" },
  { days: 7, name: "A week", accessibilityLabel: "A week, 7 days" },
];

test("selects an option when pressed", async () => {
  const onSelect = jest.fn();
  await render(<DurationChoice heading="Duration" unit="days" options={options} selected={7} onSelect={onSelect} />);

  fireEvent.press(screen.getByRole("radio", { name: "Weekend, 3 days" }));
  expect(onSelect).toHaveBeenCalledWith(3);
});

test("disables all options and ignores presses when disabled", async () => {
  const onSelect = jest.fn();
  await render(
    <DurationChoice heading="Duration" unit="days" options={options} selected={7} disabled onSelect={onSelect} />,
  );

  for (const option of screen.getAllByRole("radio")) {
    expect(option).toBeDisabled();
  }
  fireEvent.press(screen.getByRole("radio", { name: "Weekend, 3 days" }));
  expect(onSelect).not.toHaveBeenCalled();
});

test("renders the section heading without shrinking it to fit a single line", async () => {
  await render(<DurationChoice heading="Duration" unit="days" options={options} selected={7} onSelect={jest.fn()} />);

  const heading = screen.getByText("Duration");
  expect(heading.props.adjustsFontSizeToFit).toBeUndefined();
  expect(heading.props.numberOfLines).toBeUndefined();
});
