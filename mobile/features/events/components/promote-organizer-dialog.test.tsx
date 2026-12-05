import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import { PromoteOrganizerDialog } from "./promote-organizer-dialog";

test("asks before making someone an organizer", async () => {
  const onConfirm = jest.fn();
  const onCancel = jest.fn();
  await renderWithI18n(
    <PromoteOrganizerDialog name="Leila Haddad" username="leila.h" onConfirm={onConfirm} onCancel={onCancel} />,
  );

  expect(screen.getByText("Leila Haddad · @leila.h")).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: "Make them an organizer?" })).toBeOnTheScreen();
  expect(
    screen.getByText("Organizers can invite and remove people, change roles and delete the event."),
  ).toBeOnTheScreen();

  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "Confirm" }));
  expect(onConfirm).toHaveBeenCalledTimes(1);
  await user.press(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalledTimes(1);
});
