import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import UsageScreen from "./usage-screen";

const mockScreen = {
  isLoading: false,
  loadFailure: null as { offline: boolean; message: string } | null,
  retryingLoad: false,
  title: "Usage",
  usage: { lead: "You’re running", dim: "1 of 2 events." },
  rows: [
    { id: "active", label: "Active events", value: "2 at once" },
    { id: "members", label: "People per event", value: "30" },
    { id: "storage", label: "Storage per event", value: "3 GB" },
  ],
  onRetry: jest.fn(),
  onBack: jest.fn(),
};

jest.mock("../hooks/use-usage-screen", () => ({ useUsageScreen: () => mockScreen }));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const renderScreen = () =>
  renderWithI18n(<UsageScreen />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <SafeAreaProvider initialMetrics={initialMetrics}>{children}</SafeAreaProvider>
    ),
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockScreen.isLoading = false;
  mockScreen.loadFailure = null;
});

test("shows usage, free-plan limits, and the coming-soon note", async () => {
  await renderScreen();
  expect(screen.getByRole("header", { name: "Usage" })).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: "You’re running\n1 of 2 events." })).toBeOnTheScreen();
  expect(screen.getByLabelText("Active events, 2 at once")).toBeOnTheScreen();
  expect(screen.getByLabelText("People per event, 30")).toBeOnTheScreen();
  expect(screen.getByLabelText("Storage per event, 3 GB")).toBeOnTheScreen();
  expect(screen.getByText("Additional plans will be coming soon to the app.")).toBeOnTheScreen();
});

test("limits that fail to load say so in place, with Try again", async () => {
  mockScreen.loadFailure = { offline: false, message: "Something went wrong. Try again." };
  await renderScreen();
  expect(screen.getByText("Didn’t load")).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  expect(mockScreen.onRetry).toHaveBeenCalledTimes(1);
});

test("offline, the limits say so", async () => {
  mockScreen.loadFailure = { offline: true, message: "Network error. Please check your connection." };
  await renderScreen();
  expect(screen.getByText("No connection")).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Check your Wi-Fi or mobile data, then try again.");
});

test("Back leaves the screen", async () => {
  await renderScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(mockScreen.onBack).toHaveBeenCalledTimes(1);
});

test("renders the plan limits heading in edge print", async () => {
  await renderScreen();
  expect(screen.getByText("Free plan")).toHaveProp("className", expect.stringContaining("text-edge"));
});
