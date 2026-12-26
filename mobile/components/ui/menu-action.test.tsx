import { render, screen, userEvent } from "@testing-library/react-native";
import { QrCode } from "phosphor-react-native";
import { MenuAction } from "./menu-action";

test("presses through to the action", async () => {
  const onPress = jest.fn();
  await render(<MenuAction label="Invite" icon={QrCode} onPress={onPress} />);
  await userEvent.setup().press(screen.getByRole("button", { name: "Invite" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});
