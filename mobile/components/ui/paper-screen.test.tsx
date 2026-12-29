import RootLayout from "@/app/_layout";
import { render } from "@testing-library/react-native";
import { type ReactNode } from "react";
import { StatusBar } from "react-native";
import { PaperScreen } from "./paper-screen";

const mockNavBarStack: string[] = [];
jest.mock("expo-navigation-bar", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  return {
    NavigationBar: ({ style }: { style?: string }) => {
      useEffect(() => {
        if (!style) return;
        mockNavBarStack.push(style);
        return () => {
          const index = mockNavBarStack.lastIndexOf(style);
          if (index !== -1) mockNavBarStack.splice(index, 1);
        };
      }, [style]);
      return null;
    },
  };
});

let mockFocused = true;
// A provider that only shows what it wraps. Read late: the mocks below run before this file's own lines.
const mockWrap = ({ children = null }: { children?: ReactNode }) => children;
jest.mock("expo-router", () => {
  const { PaperScreen: Screen } = jest.requireActual<typeof import("./paper-screen")>("./paper-screen");
  const Stack = () => <Screen>{null}</Screen>;
  return {
    Stack: Object.assign(Stack, { Screen: () => null, Protected: () => null }),
    useIsFocused: () => mockFocused,
  };
});
jest.mock("expo-splash-screen", () => ({ preventAutoHideAsync: jest.fn() }));
jest.mock("@/app/global.css", () => ({}));
jest.mock("@/components/route-error-boundary", () => ({}));
jest.mock("@/components/required-update", () => ({ RequiredUpdate: () => null }));
jest.mock("@/context/auth-context", () => ({ AuthProvider: (props: object) => mockWrap(props), useAuth: () => ({}) }));
jest.mock("@/providers/i18n-provider", () => ({ I18nProvider: (props: object) => mockWrap(props) }));
jest.mock("@/providers/query-provider", () => ({ QueryProvider: (props: object) => mockWrap(props) }));
jest.mock("@/features/events/providers/cached-photos-provider", () => ({ CachedPhotosProvider: () => null }));
jest.mock("@/features/events/providers/upload-queue-provider", () => ({
  UploadQueueProvider: (props: object) => mockWrap(props),
}));
jest.mock("@/features/notifications/providers/notifications-provider", () => ({
  NotificationsProvider: (props: object) => mockWrap(props),
}));
jest.mock("@/theme/provider", () => ({ AppThemeProvider: (props: object) => mockWrap(props) }));

// The last one mounted is the one the phone shows.
const mounted = jest.spyOn(StatusBar, "pushStackEntry");
const clock = () => mounted.mock.lastCall?.[0].barStyle;

beforeEach(() => {
  mockFocused = true;
  mounted.mockClear();
  mockNavBarStack.length = 0;
});

test("the clock is dark on paper, also when an invite link starts the app", async () => {
  await render(<RootLayout />);
  expect(clock()).toBe("dark-content");
  expect(mockNavBarStack).toEqual(["light", "dark"]);
});

test("paper behind another screen leaves the clock alone", async () => {
  const view = await render(<PaperScreen>{null}</PaperScreen>);
  const removed = jest.spyOn(StatusBar, "popStackEntry");
  expect(clock()).toBe("dark-content");
  expect(mockNavBarStack).toEqual(["dark"]);
  mockFocused = false;
  await view.rerender(<PaperScreen>{null}</PaperScreen>);
  expect(removed).toHaveBeenCalledTimes(1);
  expect(mockNavBarStack).toEqual([]);
});
