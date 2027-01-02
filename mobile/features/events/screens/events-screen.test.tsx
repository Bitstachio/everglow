import "../testing/native-mocks";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { DEFAULT_HOME_EVENTS_FILTERS } from "../lib/home-events-filters";
import { buildEvent } from "../testing/fixtures";
import type { useEventsScreen } from "../hooks/use-events-screen";
import EventsScreen from "./events-screen";

// The cards read the upload queue; nothing uploads here.
jest.mock("../api/upload-event-photos", () => ({ uploadEventPhotos: jest.fn() }));
const mockCards: string[] = [];
jest.mock("../components/event-card", () => {
  const { EventCard } = jest.requireActual<typeof import("../components/event-card")>("../components/event-card");
  return {
    EventCard: (props: Parameters<typeof EventCard>[0]) => {
      mockCards.push(props.event.title);
      return EventCard(props);
    },
  };
});
let mockScreen: ReturnType<typeof useEventsScreen>;
jest.mock("../hooks/use-events-screen", () => ({ useEventsScreen: () => mockScreen }));

const NOW = new Date("2026-10-16T12:00:00.000Z");
const later = (hours: number) => new Date(NOW.getTime() + hours * 60 * 60 * 1000);
const lastDay = buildEvent({ id: "a", title: "Tonight", galleryClosesAt: later(5).toISOString() });
const nextWeek = buildEvent({ id: "b", title: "Next week", galleryClosesAt: later(25).toISOString() });
const ended = buildEvent({ id: "c", title: "Ended", galleryState: "CLOSED" });

const idle = jest.fn();
const home = (change: Partial<typeof mockScreen> = {}): typeof mockScreen => ({
  groups: { live: [lastDay, nextWeek], upcoming: [], closed: [ended] },
  leavingEventPreview: null,
  hasEvents: true,
  filtersEmpty: false,
  filters: {
    appliedFilters: DEFAULT_HOME_EVENTS_FILTERS,
    draftFilters: DEFAULT_HOME_EVENTS_FILTERS,
    filtersActive: false,
    filtersVisible: false,
    openFilters: idle,
    closeFilters: idle,
    toggleStatus: idle,
    toggleRole: idle,
    setSortDirection: idle,
    resetFilters: idle,
    clearFilters: idle,
    applyFilters: idle,
  },
  isLoading: false,
  loadFailure: null,
  retryingLoad: false,
  isRefreshing: false,
  isOffline: false,
  isUnreachable: false,
  savedAtLabel: null,
  now: NOW,
  profileAvatar: { userId: "user-1", name: "Ada", uri: null },
  onRefresh: idle,
  onNewEvent: idle,
  onScan: idle,
  onOpenEvent: mockOpen,
  onOpenCard: idle,
  ...change,
});
const mockOpen = jest.fn();

/** Shows Home, then changes it, and says which cards rendered for the change. */
const cardsRenderedBy = async (change: Partial<typeof mockScreen>) => {
  mockScreen = home();
  await render(<EventsScreen />);
  mockCards.length = 0;
  mockScreen = home(change);
  await screen.rerender(<EventsScreen />);
  return mockCards;
};

test("a refresh renders no card", async () => {
  expect(await cardsRenderedBy({ retryingLoad: true, isRefreshing: true })).toEqual([]);
});

test("a minute passing renders only the event on its last day", async () => {
  expect(await cardsRenderedBy({ now: later(1 / 60) })).toEqual(["Tonight"]);
  expect(screen.getByText("4h 59m left")).toBeOnTheScreen();
});

test("an event that enters its last day starts to count down, and one that ends says so", async () => {
  expect(await cardsRenderedBy({ now: later(2) })).toEqual(["Tonight", "Next week"]);
  expect(screen.getByText("23h 0m left")).toBeOnTheScreen();

  mockScreen = home({ now: later(30) });
  await screen.rerender(<EventsScreen />);
  expect(screen.queryByText(/left$/)).toBeNull();
});

test("the event being left can't be opened, and the others can", async () => {
  await cardsRenderedBy({ leavingEventPreview: { id: "a", photos: [] } });
  await fireEvent.press(screen.getByRole("button", { name: /Tonight/ }));
  expect(mockOpen).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole("button", { name: /Next week/ }));
  expect(mockOpen).toHaveBeenCalledWith(nextWeek);
});

test("the offline strip wraps with a gap between its labels", async () => {
  mockScreen = home({ isOffline: true });
  await render(<EventsScreen />);

  const offlineRow = screen.getByText("No connection").parent;
  expect(screen.getByText("Showing what’s saved").parent).toBe(offlineRow);
  expect(offlineRow).toHaveProp("className", expect.stringMatching(/\bflex-wrap\b/));
  expect(offlineRow).toHaveProp("className", expect.stringMatching(/\bgap-x-3\b/));
  expect(offlineRow).toHaveProp("className", expect.stringMatching(/\bgap-y-1\b/));
});

test("the closed-events divider wraps with a gap between its labels", async () => {
  mockScreen = home();
  await render(<EventsScreen />);

  const closedRow = screen.getByText("Closed · 1").parent;
  expect(screen.getByText("Photos deleted").parent).toBe(closedRow);
  expect(closedRow).toHaveProp("className", expect.stringMatching(/\bflex-wrap\b/));
  expect(closedRow).toHaveProp("className", expect.stringMatching(/\bgap-x-3\b/));
  expect(closedRow).toHaveProp("className", expect.stringMatching(/\bgap-y-1\b/));
});

test("leaves space above the footer actions so scrolling cards do not touch New event", async () => {
  mockScreen = home();
  await render(<EventsScreen />);

  const footer = screen.getByTestId("home-new-event").parent?.parent;
  expect(footer).toHaveProp("className", expect.stringMatching(/\bpb-footer\b/));
  expect(footer).toHaveProp("className", expect.stringMatching(/\bpt-3\b/));
});
