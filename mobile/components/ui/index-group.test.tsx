import { render, screen } from "@testing-library/react-native";
import { IndexGroup } from "./index-group";
import { IndexRow } from "./index-row";

test("a group's title is a heading above its rows", async () => {
  await render(
    <IndexGroup title="Safety">
      <IndexRow label="Blocked people" value="2" />
    </IndexGroup>,
  );
  expect(screen.getByRole("header", { name: "Safety" })).toBeOnTheScreen();
  expect(screen.getByLabelText("Blocked people, 2")).toBeOnTheScreen();
});

test("a group without a title has no heading", async () => {
  await render(
    <IndexGroup>
      <IndexRow label="Sign out" />
    </IndexGroup>,
  );
  expect(screen.queryByRole("header")).not.toBeOnTheScreen();
});
