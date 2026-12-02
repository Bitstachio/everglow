import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import { NeedOrganizerDialog } from "./need-organizer-dialog";

test("explains why leave waits and opens People", async () => {
  const onOpenPeople = jest.fn();
  const onStay = jest.fn();
  await renderWithI18n(<NeedOrganizerDialog onOpenPeople={onOpenPeople} onStay={onStay} />);

  expect(screen.getByRole("header", { name: "Every event needs an organizer" })).toBeOnTheScreen();
  expect(screen.getByText("Make someone else an organizer in People first, then you can leave.")).toBeOnTheScreen();

  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "People" }));
  expect(onOpenPeople).toHaveBeenCalledTimes(1);
  await user.press(screen.getByRole("button", { name: "Stay" }));
  expect(onStay).toHaveBeenCalledTimes(1);
});
