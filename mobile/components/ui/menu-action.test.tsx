import { render, screen, userEvent } from "@testing-library/react-native";
import { QrCode } from "phosphor-react-native";
import { MenuAction } from "./menu-action";

test("presses through to the action", async () => {
  const onPress = jest.fn();
  await render(<MenuAction label="Invite" icon={QrCode} onPress={onPress} />);
  await userEvent.setup().press(screen.getByRole("button", { name: "Invite" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("an action that can't be undone is red, and gray while it has to wait", async () => {
  await render(<MenuAction danger label="Delete the event" icon={QrCode} onPress={jest.fn()} />);
  expect(screen.getByText("Delete the event")).toHaveProp("className", expect.stringContaining("text-pencil"));

  await screen.rerender(
    <MenuAction danger reason="Under review" disabled label="Delete the event" icon={QrCode} onPress={jest.fn()} />,
  );
  expect(screen.getByText("Delete the event")).toHaveProp("className", expect.stringContaining("text-edge"));
});

test("a muted action dims its label", async () => {
  await render(<MenuAction muted label="Leave the event" icon={QrCode} onPress={jest.fn()} />);
  expect(screen.getByText("Leave the event")).toHaveProp("className", expect.stringContaining("text-edge"));
});
