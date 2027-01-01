// Integration tests compose the real screen with its data hooks.
// eslint-disable-next-line no-restricted-imports
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { pressTwice } from "@/testing/press-twice";
import { renderWithI18n } from "@/testing/render";
import { createApiError } from "@/lib/api/errors";
import { screen, userEvent, waitFor } from "@testing-library/react-native";
import { BackHandler } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { buildEvent, buildParticipant, buildPhoto } from "@/features/events/testing/fixtures";
import ReportScreen from "./report-screen";

const mockParams = jest.fn();
const mockRouter = { back: jest.fn(), canGoBack: () => true, replace: jest.fn(), dismissTo: jest.fn() };
const mockReportPhoto = jest.fn();
const mockReportMember = jest.fn();
const mockReportEvent = jest.fn();
const mockOpenEvent = buildEvent({ id: "event-1", title: "Sam & Jo’s wedding" });
let mockEvent = mockOpenEvent;
const mockParticipants = [
  buildParticipant({ userId: "u-organizer", name: "Sam Rivera", username: "sam" }),
  buildParticipant({ userId: "u-leila", name: "Leila Haddad", username: "leila.h", accessLevel: "PARTICIPANT" }),
];
let mockPhoto = buildPhoto({ id: "photo-144", addedById: "u-leila" });
let mockUserId = "u-participant";

jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: mockUserId } }) }));
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: () => Promise.resolve({ data: { data: mockEvent, meta: {} } }),
  eventsControllerGetParticipants: () => Promise.resolve({ data: { data: mockParticipants, meta: {} } }),
  photosControllerFindOne: () => Promise.resolve({ data: { data: mockPhoto, meta: {} } }),
  reportsControllerReportPhoto: (...args: unknown[]) => mockReportPhoto(...args),
  reportsControllerReportMember: (...args: unknown[]) => mockReportMember(...args),
  reportsControllerReportEvent: (...args: unknown[]) => mockReportEvent(...args),
}));
// Read on each call: jest hoists this factory above mockRouter's definition.
jest.mock("expo-router", () => ({
  router: new Proxy({}, { get: (_target, key: keyof typeof mockRouter) => mockRouter[key] }),
  useLocalSearchParams: () => mockParams(),
  useNavigation: () => ({ isFocused: () => true }),
  useFocusEffect: (effect: () => void | (() => void)) =>
    jest.requireActual<typeof import("react")>("react").useEffect(effect, [effect]),
}));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const filed = () => Promise.resolve({ data: { data: { id: "report-1" }, meta: {} } });

const renderScreen = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  return renderWithI18n(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <QueryClientProvider client={client}>
        <ReportScreen />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUserId = "u-participant";
  mockEvent = mockOpenEvent;
  mockPhoto = buildPhoto({ id: "photo-144", addedById: "u-leila" });
  mockReportPhoto.mockImplementation(filed);
  mockReportMember.mockImplementation(filed);
  mockReportEvent.mockImplementation(filed);
});

describe("a frame (10.1–10.4)", () => {
  beforeEach(() => mockParams.mockReturnValue({ id: "event-1", photoId: "photo-144" }));

  test("sends nothing until a reason is ticked, then sends it and lands on the roll", async () => {
    await renderScreen();
    expect(screen.getByRole("header", { name: "Report this photo" })).toBeOnTheScreen();
    expect(await screen.findByLabelText("Leila")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Send report" })).toBeDisabled();

    const user = userEvent.setup();
    await user.press(screen.getByRole("checkbox", { name: "Harassment" }));
    expect(screen.getByRole("checkbox", { name: "Harassment" })).toBeChecked();
    await user.press(screen.getByRole("button", { name: "Send report" }));

    await waitFor(() =>
      expect(mockRouter.dismissTo).toHaveBeenCalledWith({
        pathname: "/events/[id]",
        params: { id: "event-1", reported: "frame" },
      }),
    );
    expect(mockReportPhoto).toHaveBeenCalledWith(
      expect.objectContaining({ path: { photoId: "photo-144" }, body: { reason: "HARASSMENT" } }),
    );
  });

  test("a photo without copies (HEIC) shows its original, without asking for a thumbnail", async () => {
    mockPhoto = buildPhoto({ id: "photo-144", addedById: "u-leila", contentType: "image/heic", displayUrl: null });
    await renderScreen();
    await screen.findByLabelText("Leila");
    expect(screen.getByTestId("report-subject-photo", { includeHiddenElements: true }).props.source).toEqual([
      { uri: mockPhoto.url, cacheKey: "photo:photo-144:original" },
    ]);
  });

  test("a serious reason goes only to Everglow, and the ticket says that no one in the event is told", async () => {
    await renderScreen();
    expect(await screen.findByText(/The organizers see what was reported/)).toBeOnTheScreen();
    await user().press(screen.getByRole("checkbox", { name: "A child is at risk" }));

    // The "Goes straight to Everglow" divider already says where it goes.
    expect(screen.getByText("Goes straight to Everglow")).toBeOnTheScreen();
    expect(screen.queryByText(/The organizers see what was reported/)).not.toBeOnTheScreen();
    expect(screen.getByText("No one in the event is told about this report or who sent it.")).toBeOnTheScreen();
    // The app can't name the right emergency number for every country.
    expect(screen.queryByText(/emergency|in danger|911/i)).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Send to Everglow" })).toBeEnabled();
  });

  test("Something else opens a short note that goes with the report (10.2)", async () => {
    await renderScreen();
    const typing = user();
    await typing.press(screen.getByRole("checkbox", { name: "Something else" }));
    await typing.paste(screen.getByLabelText("A short note about what’s wrong, optional"), "  Not from this party  ");
    await typing.press(screen.getByRole("button", { name: "Send report" }));

    await waitFor(() =>
      expect(mockReportPhoto).toHaveBeenCalledWith(
        expect.objectContaining({ body: { reason: "OTHER", note: "Not from this party" } }),
      ),
    );
  });

  test("a frame gone since the menu opened says so and keeps the ticket", async () => {
    // Nobody is known for it, so nothing stands under the photo.
    mockPhoto = buildPhoto({ id: "photo-144", addedById: null });
    mockReportPhoto.mockRejectedValue(createApiError("Not found", { status: 404 }));
    await renderScreen();
    await user().press(screen.getByRole("checkbox", { name: "Spam" }));
    await user().press(screen.getByRole("button", { name: "Send report" }));

    expect(await screen.findByText("This photo isn’t in the event anymore.")).toBeOnTheScreen();
    expect(screen.queryByText("Someone")).not.toBeOnTheScreen();
    expect(screen.getByRole("checkbox", { name: "Spam" })).toBeChecked();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  test("someone at the day's limit hears when they can report again, and keeps the ticket", async () => {
    mockReportPhoto.mockRejectedValue(createApiError("Too many", { status: 429, code: "REPORT_DAILY_LIMIT_REACHED" }));
    await renderScreen();
    await user().press(screen.getByRole("checkbox", { name: "Spam" }));
    await user().press(screen.getByRole("button", { name: "Send report" }));

    expect(
      await screen.findByText(
        "You've sent all the reports you can in this event today. Try again tomorrow. You can still report a child at risk or an intimate image.",
      ),
    ).toBeOnTheScreen();
    expect(screen.getByRole("checkbox", { name: "Spam" })).toBeChecked();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  test("an organizer goes on seeing a frame they report, and the ticket doesn't promise otherwise", async () => {
    mockUserId = "u-organizer";
    await renderScreen();

    expect(await screen.findByText("The organizers see what was reported, never who reported it.")).toBeOnTheScreen();
    expect(screen.queryByText(/You won’t see this photo/)).not.toBeOnTheScreen();
  });

  test("an organizer's photo goes to Everglow, and the ticket says they won't see the report", async () => {
    mockEvent = { ...mockOpenEvent, accessLevel: "PARTICIPANT" };
    mockPhoto = buildPhoto({ id: "photo-144", addedById: "u-organizer" });
    await renderScreen();

    expect(
      await screen.findByText(
        "This report goes to Everglow. Sam won’t see it, and the organizers never see who reported it. You won’t see this photo while the report is open.",
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/The organizers see what was reported/)).not.toBeOnTheScreen();
  });

  test("Android's back goes back to the frame too", async () => {
    const listen = jest.spyOn(BackHandler, "addEventListener");
    await renderScreen();

    const press = listen.mock.calls.filter(([name]) => name === "hardwareBackPress").at(-1)?.[1];
    expect((press as (() => boolean) | undefined)?.()).toBe(true);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith({
      pathname: "/events/[id]",
      params: { id: "event-1", resume: "photo-144" },
    });
  });

  test("closing goes back to the frame it came from", async () => {
    await renderScreen();
    await user().press(screen.getByRole("button", { name: "Close" }));

    expect(mockRouter.dismissTo).toHaveBeenCalledWith({
      pathname: "/events/[id]",
      params: { id: "event-1", resume: "photo-144" },
    });
  });
});

describe("a photo reported from the grid", () => {
  beforeEach(() => {
    mockParams.mockReturnValue({ id: "event-1", photoId: "photo-144", from: "grid" });
  });

  test("closing goes back to the grid, not into the photo", async () => {
    await renderScreen();
    await user().press(screen.getByRole("button", { name: "Close" }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  test("Android's back does the same, without help", async () => {
    const listen = jest.spyOn(BackHandler, "addEventListener");
    listen.mockClear();
    await renderScreen();
    expect(listen.mock.calls.filter(([name]) => name === "hardwareBackPress")).toEqual([]);
  });
});

test.each([
  ["an organizer", "u-organizer", "Sam", "OPEN" as const],
  ["anyone in a closed event", "u-leila", "Leila", "CLOSED" as const],
])("a report about %s goes to Everglow", async (_who, userId, name, galleryState) => {
  mockEvent = { ...mockOpenEvent, galleryState };
  mockParams.mockReturnValue({ id: "event-1", userId });
  await renderScreen();

  expect(
    await screen.findByText(
      `This report goes to Everglow. ${name} won’t see it, and the organizers never see who reported it.`,
    ),
  ).toBeOnTheScreen();
  expect(screen.queryByText(/The organizers see what was reported/)).not.toBeOnTheScreen();
});

test("a person has their own reasons, and no intimate-image reason (10.5)", async () => {
  mockParams.mockReturnValue({ id: "event-1", userId: "u-leila" });
  await renderScreen();

  expect(await screen.findByRole("header", { name: "Report Leila Haddad" })).toBeOnTheScreen();
  expect(await screen.findByLabelText("@leila.h")).toBeOnTheScreen();
  expect(screen.getByRole("checkbox", { name: "Harassing people" })).toBeOnTheScreen();
  expect(screen.queryByRole("checkbox", { name: /intimate/i })).not.toBeOnTheScreen();

  await user().press(screen.getByRole("checkbox", { name: "Violence or threats" }));
  await user().press(screen.getByRole("button", { name: "Send report" }));
  await waitFor(() =>
    expect(mockReportMember).toHaveBeenCalledWith(
      expect.objectContaining({ path: { eventId: "event-1", targetUserId: "u-leila" }, body: { reason: "VIOLENCE" } }),
    ),
  );
});

test("a person report on a roll that has gone says the roll has gone", async () => {
  mockParams.mockReturnValue({ id: "event-1", userId: "u-leila" });
  mockReportMember.mockRejectedValue(createApiError("Not found", { status: 404 }));
  await renderScreen();
  await screen.findByRole("header", { name: "Report Leila Haddad" });
  await user().press(screen.getByRole("checkbox", { name: "Spam" }));
  await user().press(screen.getByRole("button", { name: "Send report" }));

  expect(await screen.findByText("This event isn’t there anymore.")).toBeOnTheScreen();
});

test("the whole roll goes to Everglow (10.6)", async () => {
  mockParams.mockReturnValue({ id: "event-1" });
  await renderScreen();

  expect(await screen.findByRole("header", { name: "Report Sam & Jo’s wedding" })).toBeOnTheScreen();
  expect(screen.getByText(/Reports about an event go to Everglow/)).toBeOnTheScreen();
  await user().press(screen.getByRole("checkbox", { name: "Spam or a scam" }));
  await user().press(screen.getByRole("button", { name: "Send report" }));

  await waitFor(() =>
    expect(mockRouter.dismissTo).toHaveBeenCalledWith({
      pathname: "/events/[id]",
      params: { id: "event-1", reported: "roll" },
    }),
  );
  expect(mockReportEvent).toHaveBeenCalledWith(expect.objectContaining({ path: { eventId: "event-1" } }));
});

const user = () => userEvent.setup();

test("two quick taps send one report", async () => {
  mockParams.mockReturnValue({ id: "event-1", photoId: "photo-144" });
  mockReportPhoto.mockReturnValue(new Promise(() => {}));
  await renderScreen();
  await userEvent.setup().press(screen.getByRole("checkbox", { name: "Harassment" }));
  await pressTwice(screen.getByRole("button", { name: "Send report" }));
  await waitFor(() => expect(mockReportPhoto).toHaveBeenCalled());
  expect(mockReportPhoto).toHaveBeenCalledTimes(1);
});
