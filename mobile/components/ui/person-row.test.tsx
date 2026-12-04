import { render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { PersonRow } from "./person-row";

test("reads the name with the role", async () => {
  await render(<PersonRow name="Leila Haddad" roleLabel="Participant" avatar={<Text>L</Text>} />);
  expect(screen.getByRole("button", { name: "Leila Haddad, Participant" })).toBeOnTheScreen();
  expect(screen.queryByText("01")).not.toBeOnTheScreen();
});

test("can show an optional index", async () => {
  await render(<PersonRow number={2} name="Leila Haddad" roleLabel="Participant" avatar={<Text>L</Text>} />);
  expect(screen.getByText("02")).toBeOnTheScreen();
});
