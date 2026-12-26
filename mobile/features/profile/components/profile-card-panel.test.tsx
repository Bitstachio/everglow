import { renderWithI18n } from "@/testing/render";
import { act, screen } from "@testing-library/react-native";
import { useForm } from "react-hook-form";
import { Dimensions } from "react-native";
import type { EditUsernameValues } from "../lib/username";
import { ProfileCardPanel } from "./profile-card-panel";

const PanelHarness = () => {
  const usernameForm = useForm<EditUsernameValues>({ defaultValues: { username: "ada" } });
  return (
    <ProfileCardPanel
      card={{
        title: "Joined Oct 2026",
        accessibilityLabel: "Ada Lovelace, @ada",
        fields: [
          { id: "name", label: "Name", value: "Ada Lovelace" },
          { id: "username", label: "Username", value: "@ada" },
        ],
      }}
      editing="username"
      opensOn={null}
      displayName="Ada Lovelace"
      usernameForm={usernameForm}
      username="ada"
      usernameView={{ kind: "idle" }}
      onLeaveUsername={jest.fn()}
      onSaveUsername={jest.fn()}
    />
  );
};

test.each([
  [0.85, 28],
  [1, 28],
  [2, 56],
])(
  "scales the inline username field height at %sx system text so letters are not clipped",
  async (fontScale, height) => {
    const usual = Dimensions.get("window");
    Dimensions.set({ window: { ...usual, fontScale } });
    try {
      await renderWithI18n(<PanelHarness />);
      const input = screen.getByLabelText("Username");
      const inputClasses = String(input.props.className ?? "").split(/\s+/);
      expect(input).toHaveStyle({ height });
      expect(inputClasses).not.toContain("h-7");

      const row = input.parent;
      const rowClasses = String(row?.props.className ?? "").split(/\s+/);
      expect(row).toHaveStyle({ minHeight: height });
      expect(rowClasses).not.toContain("h-7");
    } finally {
      await act(() => {
        Dimensions.set({ window: usual });
      });
    }
  },
);

test("removes Android font padding and centers the input so @ and handle share a baseline", async () => {
  await renderWithI18n(<PanelHarness />);
  expect(screen.getByText("@")).toHaveStyle({ includeFontPadding: false });
  expect(screen.getByLabelText("Username")).toHaveStyle({
    includeFontPadding: false,
    textAlignVertical: "center",
  });
});
