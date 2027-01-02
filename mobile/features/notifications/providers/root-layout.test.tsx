import RootLayout from "@/app/_layout";
import { render, screen, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

// Each provider leaves a mark around what it wraps. Read late: the mocks run before this file's own lines.
const mockMark = (testID: string) => {
  const Mark = ({ children }: { children?: ReactNode }) => <View testID={testID}>{children}</View>;
  return Mark;
};
jest.mock("expo-router", () => {
  const Stack = () => null;
  return { Stack: Object.assign(Stack, { Screen: () => null, Protected: () => null }) };
});
jest.mock("expo-splash-screen", () => ({ preventAutoHideAsync: jest.fn() }));
jest.mock("expo-navigation-bar", () => ({ NavigationBar: () => null }));
jest.mock("@/app/global.css", () => ({}));
jest.mock("@/components/route-error-boundary", () => ({}));
jest.mock("@/components/required-update", () => ({ RequiredUpdate: () => null }));
jest.mock("@/context/auth-context", () => ({
  AuthProvider: (props: object) => mockMark("account")(props),
  useAuth: () => ({}),
}));
jest.mock("@/providers/i18n-provider", () => ({ I18nProvider: (props: object) => mockMark("words")(props) }));
jest.mock("@/providers/query-provider", () => ({ QueryProvider: (props: object) => mockMark("requests")(props) }));
jest.mock("@/features/events/providers/cached-photos-provider", () => ({ CachedPhotosProvider: () => null }));
jest.mock("@/features/events/providers/upload-queue-provider", () => ({
  UploadQueueProvider: (props: object) => mockMark("uploads")(props),
}));
jest.mock("./notifications-provider", () => ({
  NotificationsProvider: () => mockMark("notifications")({}),
}));
jest.mock("@/theme/provider", () => ({ AppThemeProvider: (props: object) => mockMark("theme")(props) }));

// Without it the app still runs, but no phone is registered and no tap opens anything.
test("the app starts notifications once, where the account and the requests are known", async () => {
  await render(<RootLayout />);

  expect(screen.getAllByTestId("notifications")).toHaveLength(1);
  expect(
    within(within(screen.getByTestId("requests")).getByTestId("account")).getByTestId("notifications"),
  ).toBeTruthy();
});
