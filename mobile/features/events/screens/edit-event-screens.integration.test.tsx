import "../testing/native-mocks";
// eslint-disable-next-line no-restricted-imports
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, userEvent, waitFor } from "@testing-library/react-native";
import type { ComponentType } from "react";
import EditEventDescriptionScreen from "./edit-event-description-screen";
import EditEventTitleScreen from "./edit-event-title-screen";
import { buildEvent } from "../testing/fixtures";
import { createApiError, createConnectionError } from "@/lib/api/errors";

const mockFindOne = jest.fn();
const mockBack = jest.fn();

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: (...args: unknown[]) => mockFindOne(...args),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, canGoBack: () => true, replace: jest.fn() }),
  useLocalSearchParams: () => ({ id: "event-1" }),
}));
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const clients: QueryClient[] = [];

beforeEach(() => {
  mockFindOne.mockReset();
  mockBack.mockReset();
});

afterEach(() => clients.splice(0).forEach((client) => client.clear()));

const renderScreen = async (Screen: ComponentType) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  await render(
    <QueryClientProvider client={client}>
      <Screen />
    </QueryClientProvider>,
  );
};

describe.each([
  ["the name", EditEventTitleScreen, "Event name"],
  ["the note for guests", EditEventDescriptionScreen, "Note for guests, optional"],
])("editing %s", (_, Screen, field) => {
  test("an event that fails to load says so in place and retries", async () => {
    mockFindOne.mockRejectedValue(createApiError("Server error", { status: 500 }));
    await renderScreen(Screen);

    expect(await screen.findByRole("header", { name: "Couldn’t load this event" })).toBeOnTheScreen();
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");

    mockFindOne.mockResolvedValue({ data: { data: buildEvent() } });
    await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText(field)).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByTestId("screen-state-error")).not.toBeOnTheScreen());
  });

  test("offline, it says you're offline, and Back leaves", async () => {
    mockFindOne.mockRejectedValue(createConnectionError(new Error("Network request failed")));
    await renderScreen(Screen);

    expect(await screen.findByRole("header", { name: "You’re offline" })).toBeOnTheScreen();
    await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});
