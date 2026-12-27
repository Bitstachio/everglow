import { MaxTextScale } from "@/constants/text-scale";
import { act, render, screen, userEvent } from "@testing-library/react-native";
import { Dimensions, View } from "react-native";
import { IndexRow } from "./index-row";

test("a row that opens somewhere is a button named with its value", async () => {
  const onPress = jest.fn();
  await render(<IndexRow label="Username" value="@ada" onPress={onPress} />);
  await userEvent.setup().press(screen.getByRole("button", { name: "Username, @ada" }));
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(screen.getByText("@ada")).toBeOnTheScreen();
  expect(screen.getByText("›")).toBeOnTheScreen();
});

test("a row without an action only shows its value", async () => {
  await render(<IndexRow label="Email" value="ada@example.com" />);
  expect(screen.queryByRole("button")).not.toBeOnTheScreen();
  expect(screen.getByLabelText("Email, ada@example.com")).toBeOnTheScreen();
  // Nothing opens to read the rest, so it is never cut.
  expect(screen.getByText("ada@example.com")).not.toHaveProp("numberOfLines");

  await screen.rerender(<IndexRow label="Email" value="ada@example.com" preserveCase />);
  expect(screen.getByText("ada@example.com")).not.toHaveProp("numberOfLines");
});

test("someone's own words are body text as written, on one line, with the arrow apart so it is never cut off", async () => {
  await render(<IndexRow label="Description" value="Bring a jacket" preserveCase onPress={jest.fn()} />);
  const words = screen.getByText("Bring a jacket");
  expect(words).toHaveProp("className", expect.stringContaining("font-sans text-body"));
  expect(words).toHaveProp("className", expect.not.stringContaining("uppercase"));
  expect(words).toHaveProp("numberOfLines", 1);
  expect(screen.getByText("›")).toHaveProp("className", expect.stringContaining("shrink-0"));
});

test("counts stay edge-print uppercase by default", async () => {
  await render(<IndexRow label="Free plan" value="1 of 2" />);
  expect(screen.getByText("1 of 2")).toHaveProp("className", expect.stringContaining("uppercase"));
});

test("a disabled row does not open", async () => {
  const onPress = jest.fn();
  await render(<IndexRow label="Sign out" onPress={onPress} disabled />);
  const row = screen.getByRole("button", { name: "Sign out" });
  expect(row).toBeDisabled();
  await userEvent.setup().press(row);
  expect(onPress).not.toHaveBeenCalled();
});

test("an action done on the spot has no arrow", async () => {
  await render(<IndexRow action label="Sign out" onPress={jest.fn()} />);
  expect(screen.getByRole("button", { name: "Sign out" })).toBeOnTheScreen();
  expect(screen.queryByText("›")).not.toBeOnTheScreen();
});

test("a long value truncates and keeps the label whole", async () => {
  await render(
    <IndexRow
      label="Description"
      value="Bring a jacket! This is a very long text and it keeps going"
      onPress={jest.fn()}
    />,
  );
  expect(screen.getByText("Description")).toHaveProp("numberOfLines", 1);
  expect(screen.getByText("Description")).toHaveProp("className", expect.stringContaining("shrink-0"));
  expect(screen.getByText(/Bring a jacket!/)).toHaveProp("className", expect.stringContaining("flex-1"));
});

test("a row that can't be used yet reads as disabled, with the reason as its value", async () => {
  await render(<IndexRow muted disabled label="Delete the event" value="After it closes" />);
  expect(screen.getByLabelText("Delete the event, After it closes")).toBeDisabled();
  expect(screen.queryByRole("button")).toBeNull();
});

test("the value is as bright as its label, except in a dimmed row", async () => {
  await render(<IndexRow label="Email" value="ada@example.com" />);
  expect(screen.getByText("ada@example.com")).toHaveProp("className", expect.stringContaining("text-text"));
  await render(<IndexRow muted label="Delete account" value="After it closes" />);
  expect(screen.getByText("After it closes")).toHaveProp("className", expect.stringContaining("text-edge "));
});

test("a row that can't be undone is red", async () => {
  await render(<IndexRow danger label="Delete account" onPress={jest.fn()} />);
  expect(screen.getByText("Delete account")).toHaveProp("className", expect.stringContaining("text-pencil"));
  expect(screen.getByText("›")).toHaveProp("className", expect.stringContaining("text-pencil"));
});

test("a row without a value lets its label span the full width", async () => {
  await render(<IndexRow label="Blocked people" onPress={jest.fn()} />);
  const label = screen.getByText("Blocked people");
  expect(label).toHaveProp("className", expect.stringContaining("min-w-0 flex-1"));
  expect(label).toHaveProp("className", expect.not.stringContaining("max-w-[50%]"));
  expect(screen.getByText("›")).toHaveProp("className", expect.stringContaining("shrink-0"));
  expect(screen.getByText("›")).toHaveProp("className", expect.not.stringContaining("flex-1"));
});

test("an action row without a value lets its label span the full width", async () => {
  await render(<IndexRow action label="Sign out" onPress={jest.fn()} />);
  const label = screen.getByText("Sign out");
  expect(label).toHaveProp("className", expect.stringContaining("min-w-0 flex-1"));
  expect(label).toHaveProp("className", expect.not.stringContaining("max-w-[50%]"));
});

test("a row with a value or picture caps the label at half width when truncating the value", async () => {
  await render(<IndexRow label="Description" value="Bring a jacket" onPress={jest.fn()} />);
  expect(screen.getByText("Description")).toHaveProp("className", expect.stringContaining("max-w-[50%] shrink-0"));

  await render(<IndexRow label="Who was there" picture={<View testID="faces" />} onPress={jest.fn()} />);
  expect(screen.getByText("Who was there")).toHaveProp("className", expect.stringContaining("max-w-[50%] shrink-0"));
  expect(screen.getByText("›")).toHaveProp("className", expect.stringContaining("shrink-0"));
});

describe("with large text", () => {
  const usual = Dimensions.get("window");
  const phone = (width: number, fontScale: number) =>
    act(async () => Dimensions.set({ window: { ...usual, width, fontScale } }));
  afterEach(() => act(async () => Dimensions.set({ window: usual })));

  test.each([
    { width: 360, fontScale: 1, wraps: false },
    { width: 390, fontScale: 1.2, wraps: false },
    { width: 390, fontScale: 1.35, wraps: true },
    { width: 360, fontScale: 1.35, wraps: true },
    { width: 360, fontScale: 2, wraps: true },
  ])("at $width and text $fontScale the value can go under its label: $wraps", async ({ width, fontScale, wraps }) => {
    await phone(width, fontScale);
    await render(<IndexRow label="Delete the event" value="After it closes" disabled muted />);
    const label = screen.getByText("Delete the event");
    if (wraps) {
      expect(label.parent).toHaveProp("className", expect.stringContaining("flex-wrap"));
      expect(label).not.toHaveProp("numberOfLines");
    } else {
      expect(label).toHaveProp("numberOfLines", 1);
      expect(label.parent).not.toHaveProp("className", expect.stringContaining("flex-wrap"));
    }
    expect(screen.getByLabelText("Delete the event, After it closes")).toBeDisabled();
  });

  test("someone's own words stay body text, and get two lines when the row opens to read the rest", async () => {
    await phone(360, 2);
    await render(<IndexRow label="Description" value="Bring a jacket" preserveCase onPress={jest.fn()} />);
    const words = screen.getByText("Bring a jacket");
    expect(words).toHaveProp("className", expect.stringContaining("font-sans text-body"));
    expect(words).toHaveProp("numberOfLines", 2);
    expect(words).toHaveProp("maxFontSizeMultiplier", MaxTextScale.title);
    expect(screen.getByRole("button", { name: "Description, Bring a jacket" })).toBeOnTheScreen();

    await render(<IndexRow label="Email" value="ada@example.com" preserveCase />);
    expect(screen.getByText("ada@example.com")).not.toHaveProp("numberOfLines");
  });

  test("the picture, the yellow value and the arrow stay", async () => {
    await phone(360, 2);
    await render(<IndexRow label="Who was there" picture={<View testID="faces" />} onPress={jest.fn()} />);
    expect(screen.getByTestId("faces")).toBeOnTheScreen();
    expect(screen.getByText("›")).toHaveProp("className", expect.stringContaining("shrink-0"));

    await render(<IndexRow label="Reports" value="2 to check" valueNeedsYou onPress={jest.fn()} />);
    expect(screen.getByText("2 to check")).toHaveProp("className", expect.stringContaining("text-attention"));

    await render(<IndexRow action label="Sign out" onPress={jest.fn()} />);
    expect(screen.queryByText("›")).not.toBeOnTheScreen();
  });
});
