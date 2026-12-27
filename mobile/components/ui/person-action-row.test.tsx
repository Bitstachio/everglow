import { act, render, screen, userEvent, within } from "@testing-library/react-native";
import { Dimensions, Text } from "react-native";
import { PersonActionRow } from "./person-action-row";

const row = (props: Partial<Parameters<typeof PersonActionRow>[0]> = {}) => (
  <PersonActionRow
    avatar={<Text>L</Text>}
    name="Leila Haddad"
    detail={<Text>@leila.h</Text>}
    actionLabel="Let back in"
    actionA11y="Let Leila Haddad back in"
    onAction={jest.fn()}
    {...props}
  />
);

test("shows the person, and its action names them", async () => {
  const onAction = jest.fn();
  await render(row({ onAction }));
  expect(screen.getByText("@leila.h")).toBeOnTheScreen();
  expect(screen.queryByText("01")).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Let Leila Haddad back in" }));
  expect(onAction).toHaveBeenCalledTimes(1);
});

test("while it is being sent the action is busy and can't be pressed", async () => {
  await render(row({ busy: true }));
  const action = screen.getByRole("button", { name: "Let Leila Haddad back in" });
  expect(action).toBeBusy();
  expect(action).toBeDisabled();
});

test("says why it failed, and can be tried again", async () => {
  await render(row({ error: "Try again." }));
  expect(screen.getByRole("alert")).toHaveTextContent("Try again.");
  expect(screen.getByRole("button", { name: "Let Leila Haddad back in" })).toBeEnabled();
});

describe("on narrow phones and with larger text", () => {
  const usual = Dimensions.get("window");
  afterEach(() => act(async () => Dimensions.set({ window: usual })));

  test.each([
    { width: 360, fontScale: 1, wraps: true, under: false },
    { width: 390, fontScale: 1.2, wraps: true, under: false },
    { width: 390, fontScale: 1.35, wraps: true, under: true },
    { width: 360, fontScale: 1, wraps: false, under: false },
    { width: 390, fontScale: 2, wraps: true, under: true },
    { width: 390, fontScale: 2, wraps: false, under: false },
  ])("at $width and text $fontScale, wraps $wraps, the action is under the name: $under", async (at) => {
    await act(async () => Dimensions.set({ window: { ...usual, width: at.width, fontScale: at.fontScale } }));
    await render(row({ wraps: at.wraps }));
    const name = screen.getByText("Leila Haddad");
    expect(name.props.numberOfLines).toBe(at.wraps ? undefined : 1);
    const line = name.parent!.parent!;
    expect(within(line).queryByRole("button") === null).toBe(at.under);
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
