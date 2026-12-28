import { renderWithI18n } from "@/testing/render";
import { fireEvent, screen } from "@testing-library/react-native";
import { DurationChoice } from "./duration-choice";

const options = [3, 7];
const closesAfter = (days: number) => new Date(2026, 10, 1 + days);

test("selects an option when pressed", async () => {
  const onSelect = jest.fn();
  await renderWithI18n(
    <DurationChoice heading="Duration" options={options} selected={7} closesAfter={closesAfter} onSelect={onSelect} />,
  );

  fireEvent.press(screen.getByRole("radio", { name: /^3 days/ }));
  expect(onSelect).toHaveBeenCalledWith(3);
});

test("disables all options and ignores presses when disabled", async () => {
  const onSelect = jest.fn();
  await renderWithI18n(
    <DurationChoice
      heading="Duration"
      options={options}
      selected={7}
      disabled
      closesAfter={closesAfter}
      onSelect={onSelect}
    />,
  );

  for (const option of screen.getAllByRole("radio")) {
    expect(option).toBeDisabled();
  }
  fireEvent.press(screen.getByRole("radio", { name: /^3 days/ }));
  expect(onSelect).not.toHaveBeenCalled();
});

test("renders the section heading without shrinking it to fit a single line", async () => {
  await renderWithI18n(
    <DurationChoice heading="Duration" options={options} selected={7} closesAfter={closesAfter} onSelect={jest.fn()} />,
  );

  const heading = screen.getByText("Duration");
  expect(heading.props.adjustsFontSizeToFit).toBeUndefined();
  expect(heading.props.numberOfLines).toBeUndefined();
});
