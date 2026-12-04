import { render, screen, userEvent } from "@testing-library/react-native";
import { Text } from "react-native";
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
