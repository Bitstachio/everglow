import "../testing/native-mocks";
import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import { EventFooter } from "./event-footer";

const save = { title: "Save all ↓", accessibilityLabel: "Save all photos to Photos", onPress: jest.fn() };

test("blocked: one line why, one full-width action, and Save all still there", async () => {
  const onPress = jest.fn();
  await renderWithI18n(
    <EventFooter
      bottomInset={0}
      kind="blocked"
      reason="This event is full. Delete photos to make room for new ones."
      action={{ title: "Free up space", accessibilityLabel: "Free up space in the event", onPress }}
      save={save}
    />,
  );

  expect(screen.getByText("This event is full. Delete photos to make room for new ones.")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Save all photos to Photos" })).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Free up space in the event" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("blocked with nothing to do shows only the reason", async () => {
  await renderWithI18n(
    <EventFooter bottomInset={0} kind="blocked" reason="Adding photos is on hold while Everglow reviews this event." />,
  );

  expect(screen.getByText("Adding photos is on hold while Everglow reviews this event.")).toBeOnTheScreen();
  expect(screen.queryByRole("button")).not.toBeOnTheScreen();
});
