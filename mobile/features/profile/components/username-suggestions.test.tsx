import { render, screen, userEvent } from "@testing-library/react-native";
import { UsernameSuggestions } from "./username-suggestions";

test("renders suggested handles and forwards taps", async () => {
  const onPick = jest.fn();
  await render(
    <UsernameSuggestions
      suggestions={["ada.l", "ada.lovelace"]}
      onPick={onPick}
      pickLabel={(username) => `Use @${username}`}
    />,
  );
  await userEvent.setup().press(screen.getByRole("button", { name: "Use @ada.l" }));
  expect(onPick).toHaveBeenCalledWith("ada.l");
});

test("uses a minimum height with vertical padding so large system text does not clip", async () => {
  await render(
    <UsernameSuggestions suggestions={["ada.l"]} onPick={jest.fn()} pickLabel={(username) => `Use @${username}`} />,
  );
  const button = screen.getByRole("button", { name: "Use @ada.l" });
  const classes = String(button.props.className ?? "").split(/\s+/);
  expect(classes).toContain("min-h-8.5");
  expect(classes).toContain("py-1.5");
  expect(classes).not.toContain("h-8.5");
});
