import { act, render, screen, userEvent, within } from "@testing-library/react-native";
import { Dimensions, Text } from "react-native";
import { PersonRow } from "./person-row";

test("reads the name with the role when it opens someone", async () => {
  await render(
    <PersonRow name="Leila Haddad" roleLabel="Participant" avatar={<Text>L</Text>} onPress={() => undefined} />,
  );
  expect(screen.getByRole("button", { name: "Leila Haddad, Participant" })).toBeOnTheScreen();
  expect(screen.queryByText("01")).not.toBeOnTheScreen();
});

test("can show an optional index", async () => {
  await render(
    <PersonRow
      number={2}
      name="Leila Haddad"
      roleLabel="Participant"
      avatar={<Text>L</Text>}
      onPress={() => undefined}
    />,
  );
  expect(screen.getByText("02")).toBeOnTheScreen();
});

test("your own row is not a button and shows · you in edge print", async () => {
  await render(<PersonRow name="Maya Chen" youMark="you" roleLabel="Participant" avatar={<Text>M</Text>} disabled />);
  expect(screen.queryByRole("button")).not.toBeOnTheScreen();
  expect(screen.getByLabelText("Maya Chen, you, Participant")).toBeOnTheScreen();
  expect(screen.getByText("·")).toBeOnTheScreen();
  expect(screen.getByText("you")).toBeOnTheScreen();
});

test("presses open the person", async () => {
  const onPress = jest.fn();
  await render(<PersonRow name="Leila Haddad" roleLabel="Participant" avatar={<Text>L</Text>} onPress={onPress} />);
  await userEvent.press(screen.getByRole("button", { name: "Leila Haddad, Participant" }));
  expect(onPress).toHaveBeenCalled();
});

describe("on narrow phones and with larger text", () => {
  const usual = Dimensions.get("window");
  afterEach(() => act(async () => Dimensions.set({ window: usual })));

  test.each([
    { width: 360, fontScale: 1, under: false },
    { width: 390, fontScale: 1.35, under: false },
    { width: 360, fontScale: 1.35, under: true },
    { width: 390, fontScale: 2, under: true },
    { width: 390, fontScale: 3.57, under: true },
  ])("at $width and text $fontScale the role is under the name: $under", async ({ width, fontScale, under }) => {
    await act(async () => Dimensions.set({ window: { ...usual, width, fontScale } }));
    await render(<PersonRow name="Leila Haddad" roleLabel="Participant" avatar={<Text>L</Text>} />);
    const name = screen.getByText("Leila Haddad");
    expect(name).toHaveProp("numberOfLines", under ? 2 : 1);
    const beside = within(screen.getByLabelText("Leila Haddad, Participant")).getByText("Participant");
    expect(beside.parent === name.parent?.parent).toBe(under);
  });
});
