import { I18nProvider } from "@/providers/i18n-provider";
import { renderHook } from "@testing-library/react-native";
import { useProfileCard } from "./use-profile-card";

const mockUser = {
  createdAt: "2026-10-15T12:00:00.000Z",
  details: { name: "Maya Chen", username: "maya.chen", avatarUrl: "https://cdn.example/avatar.jpg" },
};
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: mockUser }) }));

const render = () => renderHook(() => useProfileCard(), { wrapper: I18nProvider });

beforeEach(() => {
  mockUser.createdAt = "2026-10-15T12:00:00.000Z";
});

test("fills the card from the account", async () => {
  const { result } = await render();

  expect(result.current.firstName).toBe("Maya");
  expect(result.current.card).toMatchObject({
    title: "Profile · joined Oct 2026",
    photoUri: "https://cdn.example/avatar.jpg",
    accessibilityLabel: "Your lab card: Maya Chen, @maya.chen",
    fields: [
      { id: "name", label: "Name", value: "Maya Chen", showEdit: false },
      { id: "username", label: "Username", value: "@maya.chen", showEdit: false },
    ],
  });
});

test("wires edit pencils on You", async () => {
  const onEditName = jest.fn();
  const onEditUsername = jest.fn();
  const { result } = await renderHook(() => useProfileCard({ onEditName, onEditUsername }), {
    wrapper: I18nProvider,
  });

  expect(result.current.card.fields).toEqual([
    {
      id: "name",
      label: "Name",
      value: "Maya Chen",
      showEdit: true,
      onEdit: onEditName,
      editAccessibilityLabel: "Edit name",
    },
    {
      id: "username",
      label: "Username",
      value: "@maya.chen",
      showEdit: true,
      onEdit: onEditUsername,
      editAccessibilityLabel: "Edit username",
    },
  ]);
});

test("keeps the membership year on the head", async () => {
  mockUser.createdAt = "2024-10-15T12:00:00.000Z";
  const { result } = await render();

  expect(result.current.card.title).toBe("Profile · joined Oct 2024");
});
