import "../testing/native-mocks";
// eslint-disable-next-line no-restricted-imports
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, userEvent, waitFor } from "@testing-library/react-native";
// eslint-disable-next-line no-restricted-imports
import { Alert } from "react-native";
import EventPeopleScreen from "./event-people-screen";
import { buildEvent, buildParticipant } from "../testing/fixtures";
import { createApiError, createConnectionError } from "@/lib/api/errors";

const mockFindOne = jest.fn();
const mockGetParticipants = jest.fn();
const mockUpdateAccess = jest.fn();
const mockBack = jest.fn();

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: (...args: unknown[]) => mockFindOne(...args),
  eventsControllerGetParticipants: (...args: unknown[]) => mockGetParticipants(...args),
  eventsControllerUpdateParticipantAccess: (...args: unknown[]) => mockUpdateAccess(...args),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, push: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({ id: "event-1" }),
}));
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const organizer = buildParticipant();
const grace = buildParticipant({
  userId: "user-2",
  name: "Grace Hopper",
  username: "grace",
  accessLevel: "PARTICIPANT",
});

const clients: QueryClient[] = [];

beforeEach(() => {
  mockFindOne.mockReset();
  mockGetParticipants.mockReset();
  mockUpdateAccess.mockReset();
  mockBack.mockReset();
  mockFindOne.mockResolvedValue({ data: { data: buildEvent({ galleryState: "OPEN" }) } });
  mockGetParticipants.mockResolvedValue({ data: { data: [organizer, grace] } });
  mockUpdateAccess.mockResolvedValue({ data: { data: { ...grace, accessLevel: "ORGANIZER" } } });
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  clients.splice(0).forEach((client) => client.clear());
});

const renderScreen = async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  await render(
    <QueryClientProvider client={client}>
      <EventPeopleScreen />
    </QueryClientProvider>,
  );
};

test("making someone an organizer is one sheet: pick Organizer, read its warning, Save", async () => {
  await renderScreen();
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  await user.press(await screen.findByRole("button", { name: "Change role" }));

  const organizerOption = await screen.findByRole("radio", { name: /^Organizer\. .*delete the whole event/ });
  await user.press(organizerOption);
  await user.press(screen.getByRole("button", { name: "Save" }));

  await waitFor(() =>
    expect(mockUpdateAccess).toHaveBeenCalledWith(
      expect.objectContaining({
        path: { eventId: "event-1", targetUserId: "user-2" },
        body: { accessLevel: "ORGANIZER" },
      }),
    ),
  );
  expect(screen.queryByRole("header", { name: "Make them an organizer?" })).not.toBeOnTheScreen();
});

test("an organizer can Invite while the gallery is open", async () => {
  await renderScreen();
  expect(await screen.findByRole("button", { name: "Invite" })).toBeOnTheScreen();
});

test("a closed gallery hides Invite on People", async () => {
  mockFindOne.mockResolvedValue({ data: { data: buildEvent({ galleryState: "CLOSED" }) } });
  await renderScreen();
  expect(await screen.findByText("Grace Hopper")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Invite" })).not.toBeOnTheScreen();
});

test("People that fail to load say so in place and retry", async () => {
  mockFindOne.mockRejectedValue(createApiError("Server error", { status: 500 }));
  await renderScreen();

  expect(await screen.findByRole("header", { name: "Couldn’t open People" })).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(mockBack).not.toHaveBeenCalled();

  mockFindOne.mockResolvedValue({ data: { data: buildEvent() } });
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Grace Hopper")).toBeOnTheScreen();
  expect(screen.queryByTestId("screen-state-error")).not.toBeOnTheScreen();
});

test("People offline say you're offline, and Back leaves", async () => {
  mockFindOne.mockRejectedValue(createConnectionError(new Error("Network request failed")));
  await renderScreen();

  expect(await screen.findByRole("header", { name: "You’re offline" })).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});
