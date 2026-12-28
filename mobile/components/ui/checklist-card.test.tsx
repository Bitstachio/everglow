import { fireEvent, render, screen } from "@testing-library/react-native";
import { ChecklistCard } from "./checklist-card";

test("each reason is a checkbox, and the divider sits after its option", async () => {
  const onPress = jest.fn();
  await render(
    <ChecklistCard
      title="Report a photo"
      options={[
        { key: "rude", label: "Rude or hurtful", checked: true },
        { key: "minor", label: "Involves a minor", checked: false, onPress },
      ]}
      divider={{ afterKey: "rude", label: "Goes straight to Everglow" }}
      footer="Anonymous to hosts."
    />,
  );
  expect(screen.getByRole("checkbox", { name: "Rude or hurtful" })).toBeChecked();
  fireEvent.press(screen.getByRole("checkbox", { name: "Involves a minor" }));
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Goes straight to Everglow")).toBeOnTheScreen();
  expect(screen.getByText("Anonymous to hosts.")).toBeOnTheScreen();
});

test("a reason is a full tap target and shows the finger on it", async () => {
  await render(
    <ChecklistCard
      title="Report a photo"
      options={[{ key: "spam", label: "Spam", checked: false, onPress: jest.fn() }]}
    />,
  );
  const reason = screen.getByRole("checkbox", { name: "Spam" });
  expect(reason).toHaveStyle({ minHeight: 44 });
  expect(reason).toHaveProp("className", expect.stringContaining("active:"));
});

test("a head too long for one line puts its number under the title", async () => {
  await render(<ChecklistCard title="What’s wrong with it" number="Anonymous" options={[]} />);
  expect(screen.getByText("Anonymous").parent).toHaveProp("className", expect.stringContaining("flex-wrap"));
});
