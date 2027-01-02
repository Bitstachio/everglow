import { MaxTextScale } from "@/constants/text-scale";
import { pressInPhotoMenu } from "@/testing/photo-menu";
import { pinDate } from "@/testing/pin-date";
import "../testing/native-mocks";
// eslint-disable-next-line no-restricted-imports
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, userEvent, waitFor, within } from "@testing-library/react-native";
// eslint-disable-next-line no-restricted-imports
import { Alert, Dimensions } from "react-native";
import type { PropsWithChildren } from "react";
// The upload New event starts, still running once settings are open.
// eslint-disable-next-line no-restricted-imports
import { useSetNewEventCoverMutation } from "../api/mutations";
import EventSettingsScreen from "./event-settings-screen";
import { calendarDateString } from "../lib/new-event";
import { buildEvent, buildParticipant, deferred } from "../testing/fixtures";
import type { EventResponseDto } from "../types";
import { pressTwice } from "@/testing/press-twice";
import { settleSheet } from "@/testing/settle-sheet";
import { createApiError, createConnectionError, toApiError } from "@/lib/api/errors";
import { formatDate } from "@/lib/format-date";

const mockFindOne = jest.fn();
const mockGetParticipants = jest.fn();
const mockUpdate = jest.fn();
const mockRemove = jest.fn();
const mockRemoveCover = jest.fn();
const mockCreateCoverUploadUrl = jest.fn();
const mockDismissAll = jest.fn();
const mockReplace = jest.fn();
const mockLimits = jest.fn();
const mockBack = jest.fn();
const mockNavigate = jest.fn();
const mockListReports = jest.fn();

let mockUser: { id: string } | null = { id: "user-1" };
let mockEventId: string | string[] = "event-1";
/** False while another screen covers this one. */
let mockInFront = true;

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: (...args: unknown[]) => mockFindOne(...args),
  eventsControllerGetParticipants: (...args: unknown[]) => mockGetParticipants(...args),
  eventsControllerUpdate: (...args: unknown[]) => mockUpdate(...args),
  eventsControllerRemoveCover: (...args: unknown[]) => mockRemoveCover(...args),
  eventsControllerCreateCoverUploadUrl: (...args: unknown[]) => mockCreateCoverUploadUrl(...args),
  eventsControllerRemove: (...args: unknown[]) => mockRemove(...args),
  usersControllerGetMyLimits: (...args: unknown[]) => mockLimits(...args),
  reportsControllerListReports: (...args: unknown[]) => mockListReports(...args),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock("expo-router", () => ({
  router: { dismissTo: jest.fn() },
  useRouter: () => ({ back: mockBack, navigate: mockNavigate, dismissAll: mockDismissAll, replace: mockReplace }),
  useLocalSearchParams: () => ({ id: mockEventId }),
  useNavigation: () => ({ isFocused: () => mockInFront }),
  useFocusEffect: jest.fn(),
}));
jest.mock("@/lib/api/upload-file", () => ({
  uploadFile: ({ mint }: { mint: (file: unknown) => Promise<unknown> }) => mint({}),
}));
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const clients: QueryClient[] = [];

const limits = () => ({
  data: {
    data: {
      plan: "FREE",
      limits: { activeEvents: 2 },
      usage: { activeEvents: 0 },
      nextClosingEvent: null,
      newEvent: {
        plan: "FREE",
        galleryWindowOptions: [3, 7, 14, 30],
        defaultGalleryWindowDays: 14,
        latestDate: "2027-11-01",
      },
    },
  },
});

const memberReport = (id: string, reportedUserId: string) => ({
  id,
  eventId: "event-1",
  targetType: "MEMBER",
  photoId: null,
  reportedUserId,
  reason: "HARASSMENT",
  note: null,
  status: "OPEN",
  queue: "ORGANIZERS",
  createdAt: "2026-11-01T12:00:00.000Z",
  updatedAt: "2026-11-01T12:00:00.000Z",
});

const settings = (client: QueryClient) => (
  <QueryClientProvider client={client}>
    <EventSettingsScreen />
  </QueryClientProvider>
);

const renderScreen = async (
  event = buildEvent(),
  participants = [buildParticipant()],
  reports: ReturnType<typeof memberReport>[] = [],
) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  mockFindOne.mockResolvedValue({ data: { data: event } });
  mockGetParticipants.mockResolvedValue({ data: { data: participants } });
  mockLimits.mockResolvedValue(limits());
  mockListReports.mockResolvedValue({ data: { data: { items: reports, nextCursor: null } } });
  mockUpdate.mockResolvedValue({ data: { data: event } });
  await render(settings(client));
  return client;
};

pinDate("2026-12-15T12:00:00.000Z");

beforeEach(() => {
  mockUser = { id: "user-1" };
  mockEventId = "event-1";
  mockInFront = true;
  mockFindOne.mockReset();
  mockGetParticipants.mockReset();
  mockUpdate.mockReset();
  mockRemove.mockReset();
  mockDismissAll.mockReset();
  mockReplace.mockReset();
  mockLimits.mockReset();
  mockBack.mockReset();
  mockNavigate.mockReset();
  mockListReports.mockReset();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  clients.splice(0).forEach((client) => client.clear());
});

test("there is a way back while settings load", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  mockFindOne.mockReturnValue(new Promise(() => {}));
  mockGetParticipants.mockReturnValue(new Promise(() => {}));
  await render(
    <QueryClientProvider client={client}>
      <EventSettingsScreen />
    </QueryClientProvider>,
  );

  expect(screen.getByTestId("screen-state-loading")).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("settings that fail to load say so in place and retry", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  mockFindOne.mockRejectedValue(new Error("offline"));
  mockGetParticipants.mockResolvedValue({ data: { data: [buildParticipant()] } });
  mockLimits.mockResolvedValue(limits());
  await render(
    <QueryClientProvider client={client}>
      <EventSettingsScreen />
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("header", { name: "Couldn’t open the event’s settings" })).toBeOnTheScreen();
  expect(mockBack).not.toHaveBeenCalled();

  mockFindOne.mockResolvedValue({ data: { data: buildEvent() } });
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(screen.queryByRole("header", { name: "Couldn’t open the event’s settings" })).not.toBeOnTheScreen(),
  );
  expect(screen.queryByTestId("screen-state-error")).not.toBeOnTheScreen();
});

test("settings that can't reach Everglow say so, and Back leaves", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  mockFindOne.mockRejectedValue(createConnectionError(new Error("Network request failed")));
  mockGetParticipants.mockResolvedValue({ data: { data: [buildParticipant()] } });
  mockLimits.mockResolvedValue(limits());
  await render(
    <QueryClientProvider client={client}>
      <EventSettingsScreen />
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t reach Everglow. Try again in a moment.");
  expect(Alert.alert).not.toHaveBeenCalled();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("settings open on the event alone, without loading its people", async () => {
  const event = buildEvent({ galleryState: "UPCOMING", date: "2026-11-07" });
  await renderScreen(event);
  expect(await screen.findByRole("button", { name: `When, ${formatDate("2026-11-07")}` })).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: event.title })).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bigName);
  expect(mockGetParticipants).not.toHaveBeenCalled();
});

test("upcoming: every schedule row can still change", async () => {
  const event = buildEvent({
    galleryState: "UPCOMING",
    date: "2026-11-07",
    timezone: "America/Halifax",
    galleryOpensAt: "2026-11-07T04:00:00.000Z",
    galleryWindowDays: 7,
    coverUrl: null,
    description: null,
  });
  await renderScreen(event);

  expect(await screen.findByText("Event settings")).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: event.title })).toBeOnTheScreen();
  expect(screen.getByText(`Opens ${formatDate(event.date)}`)).toBeOnTheScreen();

  expect(screen.getByRole("button", { name: `Name, ${event.title}` })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Cover, Add" })).toBeOnTheScreen();
  const description = screen.getByRole("button", { name: "Description, Add" });
  // Nobody wrote "Add", so it looks like the cover's.
  expect(within(description).getByText("Add")).toHaveProp("className", expect.stringContaining("uppercase"));
  expect(screen.getByRole("button", { name: `When, ${formatDate(event.date)}` })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Duration, 7 days" })).toBeOnTheScreen();
  expect(screen.getByLabelText("Storage, 0 of 3 GB")).toBeOnTheScreen();
  expect(screen.getByLabelText("Invites, Two active")).toBeOnTheScreen();
  expect(screen.getByLabelText("Delete the event, After it closes")).toBeDisabled();
  expect(screen.getByRole("button", { name: "End event now" })).toBeOnTheScreen();
  expect(screen.queryByText(/locked once the event opens/)).toBeNull();
});

test("open: date and film are locked and explain why", async () => {
  const event = buildEvent({
    galleryState: "OPEN",
    galleryClosesAt: "2026-11-17T16:00:00.000Z",
    galleryWindowDays: 30,
    coverUrl: "https://cdn.example.com/cover.jpg",
    description: "Black tie",
  });
  await renderScreen(event);

  expect(
    await screen.findByText(`Open · until ${formatDate(event.galleryClosesAt!, new Date(), event.timezone)}`),
  ).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Cover, Change" })).toBeOnTheScreen();
  const description = screen.getByRole("button", { name: "Description, Black tie" });
  expect(within(description).getByText("Black tie")).toHaveProp("className", expect.stringContaining("text-body"));
  expect(screen.getByLabelText(`When, ${formatDate(event.date)} · locked`)).toBeOnTheScreen();
  expect(screen.getByLabelText("Duration, 30 days · locked")).toBeOnTheScreen();
  expect(screen.getByText(/locked once the event opens/)).toBeOnTheScreen();
  // Right under the rows it explains, before the ways to end or delete the event.
  const page = JSON.stringify(screen.toJSON());
  expect(page.indexOf("locked once the event opens")).toBeGreaterThan(page.indexOf('"Invites'));
  expect(page.indexOf("locked once the event opens")).toBeLessThan(page.indexOf('"End event now'));
  // Delete has to wait until it closes.
  expect(screen.getByText("Delete the event")).toHaveProp("className", expect.stringContaining("text-edge"));
});

test("name opens in a sheet over settings and saves there", async () => {
  const event = buildEvent({ galleryState: "UPCOMING" });
  await renderScreen(event);
  mockUpdate.mockResolvedValue({ data: { data: { ...event, title: "Weekend picnic" } } });
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Name, Weekend meetup" }));
  const field = await screen.findByLabelText("Event name");
  expect(field).toHaveDisplayValue("Weekend meetup");
  // A long name wraps, but stays one line of text: Return saves it.
  expect(field).toHaveProp("multiline", true);
  expect(field).toHaveProp("submitBehavior", "submit");
  expect(screen.getByText("Event settings", { includeHiddenElements: true })).toBeOnTheScreen();
  expect(mockNavigate).not.toHaveBeenCalled();

  await user.clear(field);
  await user.type(field, "Weekend picnic");
  await user.press(screen.getByRole("button", { name: "Save" }));

  await waitFor(() =>
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: { eventId: "event-1" }, body: { title: "Weekend picnic" } }),
    ),
  );
  await waitFor(() => expect(screen.queryByLabelText("Event name")).toBeNull());
});

test("a blank name stays in the sheet and says why", async () => {
  await renderScreen(buildEvent({ galleryState: "UPCOMING" }));
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Name, Weekend meetup" }));
  await user.clear(await screen.findByLabelText("Event name"));
  await user.press(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText("Give the event a name")).toBeOnTheScreen();
  expect(mockUpdate).not.toHaveBeenCalled();

  await user.paste(screen.getByLabelText("Event name"), "Weekend picnic");
  await user.press(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
});

test("a second Return while the name is being saved doesn't open the field again", async () => {
  await renderScreen(buildEvent({ galleryState: "UPCOMING" }));
  const saving = deferred<unknown>();
  mockUpdate.mockReturnValue(saving.promise);
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Name, Weekend meetup" }));
  const field = await screen.findByLabelText("Event name");
  await user.paste(field, "Weekend picnic");
  // Not `fireEvent`: it would wait for the save to end.
  const pressReturn = () => act(async () => void field.props.onSubmitEditing());
  await pressReturn();
  await pressReturn();

  // What is typed now would be gone when the sheet closes, so the field doesn't take it.
  await user.paste(field, "Typed too late");
  expect(field).toHaveDisplayValue("Weekend picnic");
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

  await act(async () => saving.resolve({ data: { data: buildEvent({ title: "Weekend picnic" }) } }));
  await waitFor(() => expect(screen.queryByLabelText("Event name")).toBeNull());
  expect(mockUpdate).toHaveBeenCalledTimes(1);
});

test("on a short phone the description grows less, so its count and error stay in view above the keyboard", async () => {
  const usual = Dimensions.get("window");
  await renderScreen(buildEvent({ galleryState: "UPCOMING" }));
  await userEvent.setup().press(await screen.findByRole("button", { name: "Description, An afternoon with friends" }));
  const tallest = async (height: number) => {
    await act(async () => Dimensions.set({ window: { ...usual, fontScale: 1, height } }));
    return screen.getByLabelText("Description, optional").props.style.maxHeight;
  };
  try {
    expect(await tallest(640)).toBeLessThan(await tallest(844));
  } finally {
    await act(async () => Dimensions.set({ window: usual }));
  }
});

test("a description that couldn't be saved keeps its line breaks, and they are saved the next time", async () => {
  await renderScreen(buildEvent({ galleryState: "UPCOMING" }));
  mockUpdate.mockRejectedValueOnce(new Error("offline"));
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Description, An afternoon with friends" }));
  await user.paste(await screen.findByLabelText("Description, optional"), "Upstairs\nBring a jacket\n");
  await user.press(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Couldn’t update the description. Try again.")).toBeOnTheScreen();
  expect(screen.getByLabelText("Description, optional")).toHaveDisplayValue("Upstairs\nBring a jacket\n");

  await user.press(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(mockUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: { description: "Upstairs\nBring a jacket" } }),
    ),
  );
});

test("closing the sheet drops the draft", async () => {
  await renderScreen(buildEvent({ galleryState: "UPCOMING" }));
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Name, Weekend meetup" }));
  await user.type(await screen.findByLabelText("Event name"), " draft");
  await user.press(screen.getAllByLabelText("Dismiss")[0]);
  await waitFor(() => expect(screen.queryByLabelText("Event name")).toBeNull());

  await user.press(screen.getByRole("button", { name: "Name, Weekend meetup" }));
  expect(await screen.findByLabelText("Event name")).toHaveDisplayValue("Weekend meetup");
  expect(mockUpdate).not.toHaveBeenCalled();
});

test("a note saved blank is removed", async () => {
  const event = buildEvent({ galleryState: "UPCOMING" });
  await renderScreen(event);
  mockUpdate.mockResolvedValue({ data: { data: { ...event, description: null } } });
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Description, An afternoon with friends" }));
  expect(await screen.findByText("Leave it blank to remove it.")).toBeOnTheScreen();
  // It can hold several sentences, so the field grows with them and takes line breaks.
  expect(screen.getByLabelText("Description, optional")).toHaveProp("multiline", true);
  expect(screen.getByLabelText("Description, optional")).toHaveProp("submitBehavior", "newline");
  await user.clear(screen.getByLabelText("Description, optional"));
  await user.press(screen.getByRole("button", { name: "Save" }));

  await waitFor(() =>
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ body: { description: null } })),
  );
});

test("opens the cover menu to add a photo", async () => {
  await renderScreen(buildEvent({ galleryState: "UPCOMING", coverUrl: null }));
  await userEvent.setup().press(await screen.findByRole("button", { name: "Cover, Add" }));
  const menu = within(screen.getByTestId("photo-menu"));
  expect(menu.getByRole("button", { name: "Take a photo" })).toBeOnTheScreen();
  expect(menu.getByRole("button", { name: "Choose from Photos" })).toBeOnTheScreen();
  expect(menu.queryByRole("button", { name: "Remove the cover" })).not.toBeOnTheScreen();
});

test("removing the cover asks first, in the same sheet, and Cancel keeps it", async () => {
  await renderScreen(buildEvent({ galleryState: "OPEN", coverUrl: "https://cdn.example.com/cover.jpg" }));
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: "Cover, Change" }));
  const { onDismiss } = screen.getByTestId("photo-menu").props as { onDismiss: () => void };
  await user.press(screen.getByRole("button", { name: "Remove the cover" }));

  expect(screen.getByRole("header", { name: "Remove the cover?" })).toBeOnTheScreen();
  expect(screen.getByText("It’s removed for everyone in the event.")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Take a photo" })).not.toBeOnTheScreen();

  await user.press(screen.getByRole("button", { name: "Cancel" }));
  await act(async () => onDismiss());
  expect(mockRemoveCover).not.toHaveBeenCalled();
});

test("the cover's row says it is being removed, and doesn't look switched off", async () => {
  let finish!: () => void;
  mockRemoveCover.mockReturnValue(new Promise<object>((resolve) => (finish = () => resolve({}))));
  await renderScreen(buildEvent({ galleryState: "OPEN", coverUrl: "https://cdn.example.com/cover.jpg" }));
  await userEvent.setup().press(await screen.findByRole("button", { name: "Cover, Change" }));
  await pressInPhotoMenu("Remove the cover");

  const row = await screen.findByLabelText("Cover, Removing");
  expect(row).toBeEnabled();
  expect(row).toHaveProp("className", expect.not.stringContaining("opacity"));
  expect(screen.queryByRole("button", { name: /^Cover/ })).not.toBeOnTheScreen();

  await act(async () => finish());
  expect(await screen.findByRole("button", { name: /^Cover/ })).toBeOnTheScreen();
});

test("the cover's row still says it is being removed after leaving settings and coming back", async () => {
  let finish!: () => void;
  mockRemoveCover.mockReturnValue(new Promise<object>((resolve) => (finish = () => resolve({}))));
  const client = await renderScreen(
    buildEvent({ galleryState: "OPEN", coverUrl: "https://cdn.example.com/cover.jpg" }),
  );
  await userEvent.setup().press(await screen.findByRole("button", { name: "Cover, Change" }));
  await pressInPhotoMenu("Remove the cover");

  await screen.unmount();
  await render(settings(client));
  expect(await screen.findByLabelText("Cover, Removing")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: /^Cover/ })).not.toBeOnTheScreen();

  await act(async () => finish());
  expect(await screen.findByRole("button", { name: /^Cover/ })).toBeOnTheScreen();
});

test("the cover's row says New event's cover is still uploading", async () => {
  const upload = deferred<never>();
  mockCreateCoverUploadUrl.mockReturnValue(upload.promise);
  const client = await renderScreen(buildEvent({ galleryState: "OPEN" }));
  const form = await renderHook(() => useSetNewEventCoverMutation(), {
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  const image = { uri: "file://cover.jpg", contentType: "image/jpeg" as const };
  await act(async () => void form.result.current.mutateAsync({ eventId: "event-1", image }).catch(() => undefined));
  await form.unmount();
  await render(settings(client));

  expect(await screen.findByLabelText("Cover, Uploading")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: /^Cover/ })).not.toBeOnTheScreen();

  await act(async () => upload.reject(new Error("Offline")));
  expect(await screen.findByRole("button", { name: /^Cover/ })).toBeOnTheScreen();
});

test("opens when and film slips while upcoming", async () => {
  await renderScreen(
    buildEvent({
      galleryState: "UPCOMING",
      galleryWindowDays: 7,
      date: "2026-11-07",
    }),
  );
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: `When, ${formatDate("2026-11-07")}` }));
  expect(await screen.findByText("When it starts")).toBeOnTheScreen();
  // Only the organizer is on the roll, so nobody else will see the move.
  expect(screen.queryByText(/will see the new date/)).toBeNull();

  await user.press(screen.getAllByLabelText("Dismiss")[0]);
  await waitFor(() => expect(screen.queryByText("When it starts")).toBeNull());
  await user.press(screen.getByRole("button", { name: "Duration, 7 days" }));
  expect(await screen.findByLabelText(/^7 days, until/)).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Save" })).toBeOnTheScreen();
});

// 10:30 UTC: 10 Nov in Honolulu, already 11 Nov in Kiritimati. The phone is on one of those days
// or the other, so one of the two cases below has the phone a day off the event.
describe.each([
  { timezone: "Pacific/Kiritimati", past: [10], open: [11] },
  { timezone: "Pacific/Honolulu", past: [9], open: [10, 11] },
])("the move calendar starts on the event's today, in $timezone", ({ timezone, past, open }) => {
  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date("2026-11-10T10:30:00.000Z"),
      doNotFake: [
        "hrtime",
        "nextTick",
        "performance",
        "queueMicrotask",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "requestIdleCallback",
        "cancelIdleCallback",
        "setImmediate",
        "clearImmediate",
        "setInterval",
        "clearInterval",
        "setTimeout",
        "clearTimeout",
      ],
    });
  });
  afterEach(() => jest.useRealTimers());

  test("days already past at the event can't be picked, its today can", async () => {
    const day = (of: number) => formatDate(new Date(2026, 10, of));
    await renderScreen(buildEvent({ galleryState: "UPCOMING", date: "2026-11-20", timezone }));
    const user = userEvent.setup();

    await user.press(await screen.findByRole("button", { name: `When, ${day(20)}` }));

    for (const of of past) expect(await screen.findByLabelText(`${day(of)}, can’t be picked`)).toBeOnTheScreen();
    for (const of of open) expect(await screen.findByLabelText(day(of))).toBeOnTheScreen();
  });

  test("moving to its today says the event opens right away and locks, another day doesn't", async () => {
    const day = (of: number) => formatDate(new Date(2026, 10, of));
    const warning = "It opens right away. The date and duration can’t change after that.";
    await renderScreen(buildEvent({ galleryState: "UPCOMING", date: "2026-11-20", timezone }));
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: `When, ${day(20)}` }));

    await user.press(await screen.findByLabelText(day(open[0] + 1)));
    expect(screen.queryByText(warning)).toBeNull();
    await user.press(screen.getByLabelText(day(open[0])));
    expect(screen.getByText(warning)).toBeOnTheScreen();
    // First under the calendar, so a small screen shows it without scrolling.
    expect(screen.getByTestId("date-picker-note")).toHaveTextContent(/^It opens right away.*Photos kept until/);
  });
});

test("moves the event to another day and keeps it in its own time zone", async () => {
  const today = new Date();
  const nextMonth = (day: number) => calendarDateString(new Date(today.getFullYear(), today.getMonth() + 1, day));
  // The phone (native-mocks.tsx) is in Toronto, the event in Vancouver.
  const event = buildEvent({
    galleryState: "UPCOMING",
    date: nextMonth(10),
    timezone: "America/Vancouver",
    galleryWindowDays: 7,
  });
  const keptFrom = (day: number) => `Photos kept until ${formatDate(nextMonth(day + 6))}, then deleted for everyone`;
  mockUpdate.mockResolvedValue({ data: { data: { ...event, date: nextMonth(12) } } });
  await renderScreen(event);
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: `When, ${formatDate(nextMonth(10))}` }));
  // It says the last day too, and both follow the tap; nothing is saved yet.
  expect(await screen.findByText(keptFrom(10))).toBeOnTheScreen();
  await user.press(await screen.findByLabelText(formatDate(nextMonth(12))));
  expect(screen.getByText(keptFrom(12))).toBeOnTheScreen();
  expect(mockUpdate).not.toHaveBeenCalled();
  await user.press(screen.getByRole("button", { name: `Move to ${formatDate(nextMonth(12))}` }));

  await waitFor(() =>
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: { eventId: "event-1" }, body: { date: nextMonth(12) } }),
    ),
  );
});

test("names the days the event opens and closes where it is, not where the phone is", async () => {
  const vancouver = { date: "2030-07-01", timezone: "America/Vancouver", galleryWindowDays: 7 } as const;
  await renderScreen(
    buildEvent({
      ...vancouver,
      galleryState: "OPEN",
      galleryOpensAt: "2030-07-01T07:00:00.000Z",
      galleryClosesAt: "2030-07-08T06:59:59.999Z",
    }),
  );

  expect(await screen.findByText(/until Sun, 7 Jul 2030/i)).toBeOnTheScreen();
});

test("two quick taps move the event once, and a failed move can be tried again", async () => {
  const now = new Date();
  const day = (of: number) => new Date(now.getFullYear(), now.getMonth() + 1, of);
  await renderScreen(buildEvent({ galleryState: "UPCOMING", date: calendarDateString(day(7)) }));
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: `When, ${formatDate(day(7))}` }));
  await user.press(screen.getByRole("button", { name: formatDate(day(9)) }));

  let refuse = (_error: Error) => {};
  mockUpdate.mockReset().mockReturnValueOnce(new Promise((_resolve, reject) => (refuse = reject)));
  await pressTwice(screen.getByRole("button", { name: `Move to ${formatDate(day(9))}` }));
  await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ body: { date: calendarDateString(day(9)) } }));

  await act(async () => refuse(createConnectionError(new Error("offline"))));
  await user.press(await screen.findByRole("button", { name: `Move to ${formatDate(day(9))}` }));
  await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));
});

test("saves a new film from the slip", async () => {
  const event = buildEvent({
    galleryState: "UPCOMING",
    galleryWindowDays: 7,
    galleryWindowOptions: [3, 7, 14, 30],
  });
  mockUpdate.mockResolvedValue({ data: { data: { ...event, galleryWindowDays: 14 } } });
  await renderScreen(event);
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Duration, 7 days" }));
  await user.press(await screen.findByLabelText(/^14 days, until/));
  await user.press(screen.getByRole("button", { name: "Save" }));

  await waitFor(() =>
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: { eventId: "event-1" }, body: { galleryWindowDays: 14 } }),
    ),
  );
});

test("sends non-organizers back", async () => {
  mockFindOne.mockResolvedValue({ data: { data: buildEvent({ accessLevel: "PARTICIPANT" }) } });
  mockLimits.mockResolvedValue(limits());
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  await render(
    <QueryClientProvider client={client}>
      <EventSettingsScreen />
    </QueryClientProvider>,
  );

  await waitFor(() => expect(mockBack).toHaveBeenCalled());
});

test("a move names everyone else on the roll", async () => {
  await renderScreen(
    buildEvent({ galleryState: "UPCOMING", date: "2026-11-07", usage: { members: 3, storageBytes: "0" } }),
    [buildParticipant(), buildParticipant({ userId: "user-2" }), buildParticipant({ userId: "user-3" })],
  );
  await userEvent.setup().press(await screen.findByRole("button", { name: `When, ${formatDate("2026-11-07")}` }));
  expect(await screen.findByText("2 people will see the new date.")).toBeOnTheScreen();
});

test("a move counts only the people on the roll, not a member whose account is going", async () => {
  // Three members, one of them an account being deleted: the people list leaves it out.
  await renderScreen(
    buildEvent({ galleryState: "UPCOMING", date: "2026-11-07", usage: { members: 3, storageBytes: "0" } }),
    [buildParticipant(), buildParticipant({ userId: "user-2", name: "Grace" })],
  );
  await userEvent.setup().press(await screen.findByRole("button", { name: `When, ${formatDate("2026-11-07")}` }));
  expect(await screen.findByText("1 person will see the new date.")).toBeOnTheScreen();
});

test("when waits for the account's latest date before it opens", async () => {
  mockLimits.mockReturnValue(new Promise(() => {}));
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  mockFindOne.mockResolvedValue({ data: { data: buildEvent({ galleryState: "UPCOMING" }) } });
  mockGetParticipants.mockResolvedValue({ data: { data: [buildParticipant()] } });
  await render(
    <QueryClientProvider client={client}>
      <EventSettingsScreen />
    </QueryClientProvider>,
  );
  const when = await screen.findByLabelText(/^When, /);
  expect(when).not.toHaveProp("accessibilityRole", "button");
});

describe("the invites value comes from the roll's invites", () => {
  test("two while both invites work", async () => {
    await renderScreen(buildEvent({ galleryState: "OPEN" }));
    expect(await screen.findByLabelText("Invites, Two active")).toBeOnTheScreen();
  });

  test("one when the API lists only one", async () => {
    await renderScreen(
      buildEvent({
        galleryState: "UPCOMING",
        invites: [{ accessLevel: "PARTICIPANT", invitationUrl: "https://everglow.social/join/weekend" }],
      }),
    );
    expect(await screen.findByLabelText("Invites, One active")).toBeOnTheScreen();
  });

  test("none, with nothing to reset", async () => {
    await renderScreen(buildEvent({ galleryState: "OPEN", invites: [] }));
    expect(await screen.findByLabelText("Invites, None")).toBeOnTheScreen();
  });

  test("on hold while Everglow reviews the roll", async () => {
    await renderScreen(buildEvent({ galleryState: "OPEN", status: "UNDER_REVIEW" }));
    expect(await screen.findByLabelText("Invites, Two · on hold")).toBeOnTheScreen();
    expect(screen.getByText("On hold")).toBeOnTheScreen();
    expect(screen.queryByText(/^Open/)).not.toBeOnTheScreen();
  });

  test("closed once the roll has closed, when the API lists none", async () => {
    await renderScreen(buildEvent({ galleryState: "CLOSED", invites: [] }));
    expect(await screen.findByLabelText("Invites, Closed")).toBeOnTheScreen();
  });
});

test("invites is status only: inviting happens from the footer and People", async () => {
  await renderScreen(buildEvent({ galleryState: "OPEN" }));
  const invites = await screen.findByLabelText("Invites, Two active");
  expect(invites).not.toHaveProp("accessibilityRole", "button");
  await userEvent.setup().press(invites);
  expect(mockNavigate).not.toHaveBeenCalled();
});

describe("a closed roll", () => {
  const closed = () =>
    buildEvent({
      title: "Lake weekend",
      galleryState: "CLOSED",
      galleryClosesAt: new Date(Date.UTC(2026, 8, 21, 12, 0)).toISOString(),
      usage: { members: 11, storageBytes: "0" },
    });

  test("says when it closed and keeps the schedule locked without the open-roll note", async () => {
    await renderScreen(closed());
    expect(await screen.findByText("Closed Mon, 21 Sep")).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Duration, .* · locked$/)).toBeOnTheScreen();
    expect(screen.queryByText(/locked once the event opens/)).toBeNull();
  });

  test("has no End row, since it has ended", async () => {
    await renderScreen(closed());
    expect(await screen.findByRole("button", { name: "Delete the event" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "End event now" })).toBeNull();
  });

  test("Delete is red now that it can be used", async () => {
    await renderScreen(closed());
    expect(await screen.findByText("Delete the event")).toHaveProp("className", expect.stringContaining("text-pencil"));
  });

  test("with open reports, Delete says so and opens them", async () => {
    await renderScreen(closed(), [buildParticipant()], [memberReport("r-1", "user-2"), memberReport("r-2", "user-3")]);
    const user = userEvent.setup();
    const row = await screen.findByRole("button", { name: "Delete the event, 2 reports to check" });
    expect(screen.getByText("2 reports to check")).toHaveProp("className", expect.stringContaining("text-attention"));
    expect(screen.getByText("Delete the event")).toHaveProp("className", expect.not.stringContaining("text-pencil"));
    await user.press(row);

    expect(mockNavigate).toHaveBeenCalledWith({ pathname: "/events/[id]/reports", params: { id: "event-1" } });
    expect(screen.queryByTestId("delete-event-dialog")).toBeNull();
  });

  test("with every open report at Everglow, Delete doesn't say there is something to check", async () => {
    const withEverglow = { ...memberReport("r-1", "user-2"), queue: "PLATFORM" };
    await renderScreen(closed(), [buildParticipant()], [withEverglow]);
    const user = userEvent.setup();
    const row = await screen.findByRole("button", { name: "Delete the event, Reports with Everglow" });
    expect(screen.getByText(/^Reports with Everglow/)).toHaveProp(
      "className",
      expect.not.stringContaining("text-attention"),
    );
    await user.press(row);
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: "/events/[id]/reports", params: { id: "event-1" } });

    await screen.unmount();
    await renderScreen(closed(), [buildParticipant()], [withEverglow, memberReport("r-2", "user-3")]);
    expect(await screen.findByRole("button", { name: "Delete the event, 1 report to check" })).toBeOnTheScreen();
  });

  test("under review, Delete is off and says why", async () => {
    await renderScreen({ ...closed(), status: "UNDER_REVIEW" });
    const row = await screen.findByLabelText("Delete the event, On hold");
    expect(row).toBeDisabled();
    expect(screen.getByText("Delete the event")).toHaveProp("className", expect.stringContaining("text-edge"));
    expect(screen.queryByRole("button", { name: /^Delete the event/ })).toBeNull();
  });

  test("deletes the roll from its slip and goes Home", async () => {
    mockRemove.mockResolvedValue({ data: undefined });
    await renderScreen(closed());
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Delete the event" }));

    expect(await screen.findByText("Closed Mon, 21 Sep · 11 people")).toBeOnTheScreen();
    expect(screen.getByText(/for all 11 people/)).toBeOnTheScreen();
    // iOS reports the dismissal through the Modal once the sheet has gone, and
    // the sheet leaves the tree when its close animation ends, so take the
    // callback while the slip is open rather than racing that animation.
    const { onDismiss } = screen.getByTestId("delete-event-dialog").props as { onDismiss: () => void };
    // The second tap of a double tap, while the sheet slides up under the finger.
    await user.press(screen.getByTestId("delete-event-confirm"));
    expect(mockRemove).not.toHaveBeenCalled();
    await settleSheet("delete-event-dialog");
    await user.press(screen.getByTestId("delete-event-confirm"));

    await waitFor(() => expect(mockRemove).toHaveBeenCalled());
    // Home only once the slip has gone: a dismissal while it is still open does nothing.
    expect(mockReplace).not.toHaveBeenCalled();
    await waitFor(() => {
      onDismiss();
      expect(mockDismissAll).toHaveBeenCalled();
    });
    expect(mockReplace).toHaveBeenCalledWith("/events");
    expect(mockRemove).toHaveBeenCalledWith(expect.objectContaining({ path: { eventId: "event-1" } }));
  });

  test("a delete that ends under another screen doesn't go Home over it", async () => {
    const deleting = deferred<object>();
    mockRemove.mockReturnValue(deleting.promise);
    await renderScreen(closed());
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Delete the event" }));
    const { onDismiss } = (await screen.findByTestId("delete-event-dialog")).props as { onDismiss: () => void };
    await settleSheet("delete-event-dialog");
    await user.press(screen.getByTestId("delete-event-confirm"));
    await waitFor(() => expect(mockRemove).toHaveBeenCalledTimes(1));

    mockInFront = false;
    await act(async () => deleting.resolve({ data: undefined }));
    await waitFor(() => expect(screen.queryByTestId("delete-event-dialog")).toBeNull());
    await act(async () => onDismiss());

    expect(mockDismissAll).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test("a refused delete says why and stays", async () => {
    mockRemove.mockRejectedValue(createApiError("Forbidden", { status: 403, code: "EVENT_HAS_OPEN_REPORTS" }));
    await renderScreen(closed());
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Delete the event" }));
    await settleSheet("delete-event-dialog");
    await user.press(screen.getByTestId("delete-event-confirm"));

    expect(await screen.findByText(/reports waiting for a decision/)).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test("a delete without an answer isn't said to have failed, and the event is loaded again", async () => {
    mockRemove.mockRejectedValue(toApiError({ request: {} }));
    await renderScreen(closed());
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Delete the event" }));
    await settleSheet("delete-event-dialog");
    mockFindOne.mockClear();
    await user.press(screen.getByTestId("delete-event-confirm"));

    expect(
      await screen.findByText("We couldn’t confirm the event was deleted. Check your connection."),
    ).toBeOnTheScreen();
    await waitFor(() => expect(mockFindOne).toHaveBeenCalled());
  });

  test("trying again goes Home when the first try had deleted it after all", async () => {
    mockRemove.mockRejectedValueOnce(toApiError({ request: {} }));
    mockRemove.mockRejectedValue(createApiError("Not found", { status: 404, code: "NOT_FOUND" }));
    await renderScreen(closed());
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Delete the event" }));
    const { onDismiss } = (await screen.findByTestId("delete-event-dialog")).props as { onDismiss: () => void };
    await settleSheet("delete-event-dialog");
    await user.press(screen.getByTestId("delete-event-confirm"));
    await screen.findByText(/We couldn’t confirm the event was deleted/);
    await user.press(screen.getByTestId("delete-event-confirm"));

    await waitFor(() => expect(screen.queryByTestId("delete-event-dialog")).toBeNull());
    await act(async () => onDismiss());
    expect(mockReplace).toHaveBeenCalledWith("/events");
  });
});

test.each(["UPCOMING", "OPEN"] as const)(
  "an %s event can be ended here, and Delete is off until it closes",
  async (galleryState) => {
    await renderScreen(buildEvent({ galleryState }));
    const user = userEvent.setup();

    const row = await screen.findByLabelText("Delete the event, After it closes");
    expect(row).toBeDisabled();
    expect(screen.queryByRole("button", { name: /^Delete the event/ })).toBeNull();

    await user.press(screen.getByRole("button", { name: "End event now" }));
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: "/events/[id]/end-early", params: { id: "event-1" } });
    expect(mockRemove).not.toHaveBeenCalled();
  },
);

const endedEvent = (overrides: Partial<EventResponseDto> = {}) =>
  buildEvent({
    deactivatedAt: "2026-10-19T12:00:00.000Z",
    galleryClosesAt: "2026-10-20T23:59:59.999Z",
    invites: [],
    usage: { members: 3, storageBytes: "2048" },
    ...overrides,
  });
const NO_PHOTOS = { usage: { members: 3, storageBytes: "0" } };

test("an event an organizer ended can't be ended again, and says until when its photos stay", async () => {
  await renderScreen(endedEvent());

  expect(await screen.findByText("Ended · photos until Tue, 20 Oct")).toBeOnTheScreen();
  expect(screen.getByLabelText("Invites, Closed")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "End event now" })).toBeNull();
  expect(screen.queryByText(/locked once the event opens/)).toBeNull();
  // The first day it can be deleted.
  expect(screen.getByLabelText("Delete the event, From Wed, 21 Oct")).toBeDisabled();
});

test.each<[string, Partial<EventResponseDto>, string]>([
  // Its last day ends at 23:59 there, when it is already the 21st in London and still the 20th in Vancouver.
  [
    "counts in the event's days",
    { timezone: "America/Toronto", galleryClosesAt: "2026-10-21T03:59:59.999Z" },
    "From Wed, 21 Oct",
  ],
  ["waits for a review first", { status: "UNDER_REVIEW" }, "On hold"],
  ["names no day while it is suspended", { status: "SUSPENDED" }, "After it closes"],
  ["waits for a review without photos too", { ...NO_PHOTOS, status: "UNDER_REVIEW" }, "On hold"],
  ["is Everglow's while suspended without photos", { ...NO_PHOTOS, status: "SUSPENDED" }, "After it closes"],
])("Delete on an event that ended %s", async (_, overrides, value) => {
  await renderScreen(endedEvent(overrides));
  expect(await screen.findByLabelText(`Delete the event, ${value}`)).toBeDisabled();
});

test("an event that ended and has no photos left can be deleted right away", async () => {
  await renderScreen(endedEvent(NO_PHOTOS));
  // Nothing is kept until a day.
  expect(await screen.findByText("Ended")).toBeOnTheScreen();
  expect(screen.queryByText(/photos until/)).not.toBeOnTheScreen();
  await userEvent.setup().press(await screen.findByRole("button", { name: "Delete the event" }));

  expect(await screen.findByText("The event disappears for all 3 people. This can’t be undone.")).toBeOnTheScreen();
});

test("a film change refused because the roll opened says so and reloads the roll", async () => {
  const event = buildEvent({ galleryState: "UPCOMING", galleryWindowDays: 7, galleryWindowOptions: [3, 7, 14, 30] });
  await renderScreen(event);
  mockUpdate.mockRejectedValue(createApiError("Locked", { status: 409, code: "EVENT_SCHEDULE_LOCKED" }));
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Duration, 7 days" }));
  await user.press(await screen.findByLabelText(/^14 days, until/));
  await user.press(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText("The date and duration can only change before the event opens.")).toBeOnTheScreen();
  await waitFor(() => expect(mockFindOne).toHaveBeenCalledTimes(2));
});

test("two quick taps save the duration once", async () => {
  await renderScreen(buildEvent({ galleryState: "UPCOMING", galleryWindowDays: 7 }));
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: "Duration, 7 days" }));
  await user.press(screen.getByRole("radio", { name: /30 days/ }));
  mockUpdate.mockReset().mockReturnValue(new Promise(() => {}));
  await pressTwice(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  for (const option of screen.getAllByRole("radio")) {
    expect(option).toBeDisabled();
  }
});

test("two quick taps delete the event once", async () => {
  await renderScreen(buildEvent({ galleryState: "CLOSED" }));
  mockRemove.mockReturnValue(new Promise(() => {}));
  await userEvent.setup().press(await screen.findByRole("button", { name: /^Delete/ }));
  await pressTwice(screen.getAllByRole("button", { name: /^Delete/ }).at(-1)!);
  await waitFor(() => expect(mockRemove).toHaveBeenCalled());
  expect(mockRemove).toHaveBeenCalledTimes(1);
});

test("an event they're not in any more says so, without a Try again that can't help", async () => {
  mockFindOne.mockRejectedValue(createApiError("Forbidden", { status: 403 }));
  mockGetParticipants.mockRejectedValue(createApiError("Forbidden", { status: 403 }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  mockLimits.mockResolvedValue(limits());
  await render(
    <QueryClientProvider client={client}>
      <EventSettingsScreen />
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("header", { name: "You can’t open this event" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Back to your events" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
});
