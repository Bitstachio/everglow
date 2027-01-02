// Integration tests compose the real screens with their data hooks.
// eslint-disable-next-line no-restricted-imports
import { focusManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { pressTwice } from "@/testing/press-twice";
import { renderWithI18n } from "@/testing/render";
import { createApiError, createConnectionError } from "@/lib/api/errors";
import { act, fireEvent, screen, userEvent, waitFor, within } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { eventsKeys } from "@/features/events/api/keys";
import { readRemembering } from "@/features/events/api/refusals";
import { buildEvent, buildParticipant, buildPhoto } from "@/features/events/testing/fixtures";
// Put the reports in the cache, for a page without a network.
// eslint-disable-next-line no-restricted-imports
import { moderationKeys } from "../api/keys";
import type { ReportResponseDto } from "../types";
import ReportCheckScreen from "./report-check-screen";
import ReportsScreen from "./reports-screen";

const mockParams = jest.fn();
const mockRouter = { back: jest.fn(), canGoBack: () => true, replace: jest.fn(), navigate: jest.fn() };
const mockListReports = jest.fn();
const mockResolve = jest.fn();
const mockEvent = buildEvent({ id: "event-1", title: "Sam & Jo’s wedding" });
const mockParticipants = [
  buildParticipant({ userId: "u-organizer", name: "Sam Rivera", username: "sam" }),
  buildParticipant({ userId: "u-marcus", name: "Marcus Bell", username: "marcus", accessLevel: "PARTICIPANT" }),
];
/** The people list fails to load from now on. */
let mockPeopleFail = false;
/** The people list answers once this is done. */
let mockPeopleWait = Promise.resolve();
/** Answers with one photo and newly signed links. */
const mockFindPhoto = jest.fn();
// Newest first: photo-144 is the roll's 2nd frame.
const mockPhotos = [
  buildPhoto({ id: "photo-144", addedById: "u-marcus" }),
  buildPhoto({ id: "photo-1", addedById: "u-organizer" }),
];

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  photosControllerFindOne: (options: unknown) => mockFindPhoto(options),
  eventsControllerFindOne: () => Promise.resolve({ data: { data: mockEvent, meta: {} } }),
  eventsControllerGetParticipants: () =>
    mockPeopleWait.then(() => {
      if (mockPeopleFail) throw new Error("offline");
      return { data: { data: mockParticipants, meta: {} } };
    }),
  photosControllerListPhotos: () =>
    Promise.resolve({ data: { data: { items: mockPhotos, nextCursor: null }, meta: {} } }),
  // The API filters by `status`; the mock does the same with whatever the test listed.
  reportsControllerListReports: async (options: { query?: { status?: string } }) => {
    const response = await mockListReports(options);
    const status = options.query?.status;
    if (!status) return response;
    const page = response.data.data;
    return {
      ...response,
      data: {
        ...response.data,
        data: { ...page, items: page.items.filter((item: ReportResponseDto) => item.status === status) },
      },
    };
  },
  reportsControllerResolveReport: (...args: unknown[]) => mockResolve(...args),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: "u-organizer" } }) }));
// React Native's default mock discards props.
jest.mock("react-native/Libraries/Components/RefreshControl/RefreshControl", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: import("react-native").RefreshControlProps) => <View {...props} /> };
});
// Read on each call: jest hoists this factory above mockRouter's definition.
jest.mock("expo-router", () => ({
  router: new Proxy({}, { get: (_target, key: keyof typeof mockRouter) => mockRouter[key] }),
  useLocalSearchParams: () => mockParams(),
  useNavigation: () => ({ isFocused: () => true }),
  useFocusEffect: jest.fn(),
}));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

let next = 0;
const report = (overrides: Partial<ReportResponseDto> = {}): ReportResponseDto => ({
  id: `report-${++next}`,
  eventId: "event-1",
  targetType: "PHOTO",
  photoId: "photo-144",
  reportedUserId: "u-marcus",
  reason: "NUDITY_OR_SEXUAL",
  note: null,
  status: "OPEN",
  queue: "ORGANIZERS",
  resolvedAt: null,
  createdAt: "2026-10-30T10:00:00.000Z",
  ...overrides,
});
const listed = (items: ReportResponseDto[]) =>
  Promise.resolve({ data: { data: { items, nextCursor: null }, meta: {} } });

const newClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });

const renderWithClient = (ui: React.ReactElement, client = newClient()) => {
  return renderWithI18n(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </SafeAreaProvider>,
  );
};

/** 10.9 Remove the photo, then confirm on the delete slip. */
const removeTheFrame = async () => {
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: "Remove the photo" }));
  await user.press(await screen.findByRole("button", { name: "Delete it" }));
};

beforeEach(() => {
  jest.clearAllMocks();
  mockEvent.timezone = "UTC";
  mockEvent.galleryState = "OPEN";
  mockEvent.status = "ACTIVE";
  mockParticipants[1] = { ...mockParticipants[1], photoCount: 0 };
  mockParams.mockReturnValue({ id: "event-1", key: "frame:photo-144" });
  mockResolve.mockResolvedValue({ data: { data: report({ status: "ACTIONED" }), meta: {} } });
});

test("10.8 lists one ticket per frame with its reasons, never who reported it", async () => {
  mockParams.mockReturnValue({ id: "event-1" });
  mockListReports.mockImplementation(() =>
    listed([
      report(),
      report(),
      report({ reason: "SPAM" }),
      report({ targetType: "MEMBER", photoId: null, reason: "HARASSMENT" }),
      report({ status: "DISMISSED", resolvedAt: new Date().toISOString() }),
    ]),
  );
  await renderWithClient(<ReportsScreen />);

  expect(await screen.findByRole("header", { name: "2 to check in your event." })).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: "Reports" })).toBeOnTheScreen();
  expect(screen.queryByText("With Everglow")).not.toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Photo 2 · by Marcus, 3 reports · nudity · hidden" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Marcus Bell, 1 report · harassment" })).toBeOnTheScreen();
  expect(screen.getByText("Done · 1 this week")).toBeOnTheScreen();

  await userEvent.setup().press(screen.getByRole("button", { name: /Photo 2/ }));
  expect(mockRouter.navigate).toHaveBeenCalledWith({
    pathname: "/events/[id]/report-check",
    params: { id: "event-1", key: "frame:photo-144" },
  });
});

test("10.9 one decision closes the photo's reports, then goes back to the list", async () => {
  const newest = "2026-10-30T11:00:00.000Z";
  mockListReports.mockImplementation(() => listed([report({ createdAt: newest }), report({ reason: "SPAM" })]));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByRole("header", { name: "Photo 2 · 2 reports" })).toBeOnTheScreen();
  expect(screen.getByText("Nudity · 1\nSpam · 1")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Remove Marcus from the event" })).toBeOnTheScreen();

  await userEvent.setup().press(screen.getByRole("button", { name: "Send to Everglow" }));

  await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
  expect(mockResolve).toHaveBeenCalledWith(
    expect.objectContaining({
      path: { reportId: expect.any(String) },
      body: { action: "DISMISS", shown: { newestTargetReportAt: newest } },
    }),
  );
});

test("reads each reporter's note out with its label, under one heading, and shows it whole", async () => {
  const long = "She asked us not to share this one. ".repeat(13).trim();
  mockListReports.mockImplementation(() =>
    listed([
      report({ reason: "OTHER", note: long }),
      report({ reason: "OTHER", note: "Please take it down" }),
      report(),
    ]),
  );
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByLabelText(`Note, ${long}`)).toHaveTextContent(long);
  expect(screen.getByLabelText("Note, Please take it down")).toBeOnTheScreen();
  expect(screen.getAllByText("Notes", { includeHiddenElements: true })).toHaveLength(1);
  expect(screen.getByText(long).props.numberOfLines).toBeUndefined();
});

test("counts the reports beside a reason only when there are several", async () => {
  mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" })]));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByRole("header", { name: "Photo 2 · 1 report" })).toBeOnTheScreen();
  expect(screen.getByText("Spam")).toBeOnTheScreen();
});

describe("the picture leaves room for why it was reported", () => {
  const lay = async (page: number, details: { width: number; height: number }) => {
    await fireEvent(screen.getByTestId("report-check-page"), "layout", { nativeEvent: { layout: { height: page } } });
    await fireEvent(screen.getByTestId("report-check-details"), "layout", { nativeEvent: { layout: details } });
  };
  const details = { width: 325, height: 77 };

  test("lower than square on a small phone, and lower still with a note", async () => {
    mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" })]));
    await renderWithClient(<ReportCheckScreen />);
    const height = async () => {
      const photo = await screen.findByRole("imagebutton", { name: "The reported photo, blurred. Tap to look." });
      await lay(420, details);
      return photo.props.style.height;
    };
    const alone = await height();
    expect(alone).toBeLessThan(details.width);
    expect(alone + details.height).toBeLessThan(420);
    await screen.unmount();

    mockListReports.mockImplementation(() => listed([report({ reason: "OTHER", note: "Please take it down" })]));
    await renderWithClient(<ReportCheckScreen />);
    expect(await height()).toBeLessThan(alone);
  });

  test("shows nothing until its height is known, so nothing on the page moves", async () => {
    mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" })]));
    await renderWithClient(<ReportCheckScreen />);
    const hidden = async () =>
      String((await screen.findByTestId("report-check-body")).props.className ?? "").includes("opacity-0");
    expect(await hidden()).toBe(true);

    await lay(420, details);
    expect(await hidden()).toBe(false);
    expect(screen.getByRole("imagebutton").props.style.height).toBeLessThan(details.width);
  });

  test("doesn't use the page's height from before the buttons were there", async () => {
    let answer: () => void = () => {};
    const waiting = new Promise<void>((resolve) => (answer = resolve));
    mockListReports.mockImplementation(async () => {
      await waiting;
      return listed([report({ reason: "SPAM" })]);
    });
    await renderWithClient(<ReportCheckScreen />);
    await fireEvent(screen.getByTestId("report-check-page"), "layout", { nativeEvent: { layout: { height: 700 } } });
    await act(async () => answer());

    await fireEvent(await screen.findByTestId("report-check-details"), "layout", { nativeEvent: { layout: details } });
    expect(screen.getByTestId("report-check-body").props.className).toContain("opacity-0");
  });

  test("a page without a picture has nothing to wait for", async () => {
    mockParams.mockReturnValue({ id: "event-1", key: "frame:photo-deleted" });
    mockListReports.mockImplementation(() => listed([report({ photoId: "photo-deleted", reason: "SPAM" })]));
    await renderWithClient(<ReportCheckScreen />);

    expect(String((await screen.findByTestId("report-check-body")).props.className ?? "")).not.toContain("opacity-0");
  });

  test("square when there is room, for a person too", async () => {
    mockParams.mockReturnValue({ id: "event-1", key: "person:u-marcus" });
    mockListReports.mockImplementation(() => listed([report({ targetType: "MEMBER", photoId: null })]));
    await renderWithClient(<ReportCheckScreen />);
    await screen.findByTestId("report-check-picture");
    await lay(700, details);
    expect(screen.getByTestId("report-check-picture")).toHaveStyle({ height: details.width });
  });

  test("a tap shows the whole photo, in its own shape", async () => {
    mockListReports.mockImplementation(() => listed([report()]));
    await renderWithClient(<ReportCheckScreen />);
    const photo = await screen.findByRole("imagebutton", { name: "The reported photo, blurred. Tap to look." });
    await lay(420, details);
    await userEvent.setup().press(photo);
    await fireEvent(screen.getByTestId("report-check-photo", { includeHiddenElements: true }), "load", {
      nativeEvent: { source: { width: 3000, height: 4000 } },
    });
    const looked = screen.getByRole("imagebutton", { name: "The reported photo." });
    expect(looked).toHaveStyle({ aspectRatio: 0.75 });
    expect(looked.props.style.height).toBeUndefined();
  });
});

describe("keeping a photo that someone else reported meanwhile", () => {
  const first = report({ reason: "SPAM", createdAt: "2026-10-30T10:00:00.000Z" });
  const second = report({ reason: "SPAM", note: "He sent it to everyone", createdAt: "2026-10-30T11:00:00.000Z" });
  const keep = () => screen.findByRole("button", { name: "Keep it, it’s fine" });
  const datesSent = () => mockResolve.mock.calls.map(([options]) => options.body.shown?.newestTargetReportAt);

  // As the API does: a dismissal that says what was shown is refused when it would close a newer report.
  beforeEach(() => {
    mockListReports.mockImplementation(() => listed([first]));
    mockResolve.mockImplementation(async ({ body }) => {
      mockListReports.mockImplementation(() => listed([second, first]));
      if (body.shown && body.shown.newestTargetReportAt < second.createdAt) {
        throw createApiError("Changed", { status: 409, code: "CHANGED_SINCE_SHOWN" });
      }
      return { data: { data: report({ status: "DISMISSED" }), meta: {} } };
    });
  });

  test("stays, says so and shows the new report, which the next tap then closes too", async () => {
    await renderWithClient(<ReportCheckScreen />);
    const user = userEvent.setup();

    await user.press(await keep());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Someone else reported this too. Check again before you decide.",
    );
    expect(await screen.findByRole("header", { name: "Photo 2 · 2 reports" })).toBeOnTheScreen();
    expect(screen.getByText("He sent it to everyone")).toBeOnTheScreen();
    expect(mockRouter.back).not.toHaveBeenCalled();

    await user.press(await keep());

    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(datesSent()).toEqual([first.createdAt, second.createdAt]);
  });

  test("takes two quick taps as one, after the refusal too", async () => {
    await renderWithClient(<ReportCheckScreen />);

    await pressTwice(await keep());
    expect(await screen.findByRole("header", { name: "Photo 2 · 2 reports" })).toBeOnTheScreen();
    expect(datesSent()).toEqual([first.createdAt]);

    await pressTwice(await keep());
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(datesSent()).toEqual([first.createdAt, second.createdAt]);
  });

  test("isn't asked about when the photo is removed", async () => {
    await renderWithClient(<ReportCheckScreen />);

    await removeTheFrame();

    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(mockResolve.mock.calls[0][0].body).toEqual({ action: "REMOVE_PHOTO" });
  });
});

test("tells when a photo was added on the event's clock, and doesn't cut the label", async () => {
  mockEvent.timezone = "Asia/Kathmandu";
  mockListReports.mockImplementation(() => listed([report()]));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByText("Marcus Bell")).toBeOnTheScreen();
  expect(screen.getByText("When")).toBeOnTheScreen();
  expect(screen.getByText(/^[^·]*, \d\d:\d\d$/)).toBeOnTheScreen();
  expect(String(screen.getByText("Added by").props.className).split(" ")).toContain("shrink-0");
});

test("a failed decision says so and stays", async () => {
  mockListReports.mockImplementation(() => listed([report()]));
  mockResolve.mockRejectedValue(createApiError("Can’t reach Everglow. Try again in a moment."));
  await renderWithClient(<ReportCheckScreen />);

  await removeTheFrame();

  expect(await screen.findByRole("alert")).toBeOnTheScreen();
  expect(mockRouter.back).not.toHaveBeenCalled();
});

test("a decision someone else already made just goes back", async () => {
  mockListReports.mockImplementation(() => listed([report()]));
  mockResolve.mockRejectedValue(createApiError("Already", { status: 409, code: "REPORT_ALREADY_RESOLVED" }));
  await renderWithClient(<ReportCheckScreen />);

  await removeTheFrame();

  await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
});

test("shows a photo again once the API answers with the event's photos after refusing them", async () => {
  const client = newClient();
  const refused = Promise.reject(createApiError("Forbidden", { status: 403, code: "FORBIDDEN" }));
  await readRemembering(client, "photos", "event-1", new AbortController().signal, refused).catch(() => {});
  mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" })]));

  await renderWithClient(<ReportCheckScreen />, client);

  expect(await screen.findByRole("button", { name: "Remove the photo" })).toBeOnTheScreen();
  expect(screen.queryByText("This photo can’t be shown.")).not.toBeOnTheScreen();
});

describe("a photo without copies (HEIC)", () => {
  const heic = buildPhoto({ id: "photo-144", addedById: "u-marcus", contentType: "image/heic", displayUrl: null });
  const original = [{ uri: heic.url, cacheKey: "photo:photo-144:original" }];
  const listedPhoto = mockPhotos[0];
  beforeEach(() => {
    mockPhotos[0] = heic;
    mockListReports.mockImplementation(() => listed([report()]));
  });
  afterEach(() => {
    mockPhotos[0] = listedPhoto;
  });

  test("shows its original in the list, never asking for a thumbnail", async () => {
    mockParams.mockReturnValue({ id: "event-1" });
    await renderWithClient(<ReportsScreen />);
    expect((await screen.findByTestId("report-row-photo", { includeHiddenElements: true })).props.source).toEqual(
      original,
    );
  });

  test("shows its original on the ticket, blurred until the organizer looks", async () => {
    await renderWithClient(<ReportCheckScreen />);
    const photo = await screen.findByTestId("report-check-photo", { includeHiddenElements: true });
    expect(photo.props.source).toEqual(original);
    expect(photo.props.blurRadius).toBe(40);
  });
});

test("a reported photo goes with the event's closing time when there is no network, on the ticket and in the list", async () => {
  jest.useFakeTimers({ advanceTimers: true });
  const closesAt = mockEvent.galleryClosesAt;
  mockEvent.galleryClosesAt = new Date(Date.now() + 30_000).toISOString();
  mockListReports.mockImplementation(() => listed([report()]));
  try {
    await renderWithClient(
      <>
        <ReportCheckScreen />
        <ReportsScreen />
      </>,
    );
    const pictures = () => screen.queryAllByTestId(/^report-(check|row)-photo$/, { includeHiddenElements: true });
    await waitFor(() => expect(pictures()).toHaveLength(2));

    await act(async () => onlineManager.setOnline(false));
    await act(async () => void (await jest.advanceTimersByTimeAsync(60_000)));
    expect(pictures()).toHaveLength(0);
  } finally {
    mockEvent.galleryClosesAt = closesAt;
    await act(async () => onlineManager.setOnline(true));
    jest.useRealTimers();
  }
});

describe("a reported photo that doesn't load", () => {
  const renewed = (n: number) => ({
    data: { data: { ...mockPhotos[0], displayUrl: null, url: `https://photos.test/renewed-${n}` }, meta: {} },
  });
  const photo = () => screen.findByTestId("report-check-photo", { includeHiddenElements: true });
  const failToLoad = async () =>
    fireEvent(await photo(), "error", {
      nativeEvent: { error: "Download marked as failed because of invalid response status code 403" },
    });
  /** The copy, the original, and the original with a renewed link. */
  const failForGood = async () => {
    await failToLoad();
    await waitFor(async () => expect((await photo()).props.source[0].cacheKey).toBe("photo:photo-144:original"));
    await failToLoad();
    await waitFor(async () => expect((await photo()).props.source[0].uri).toBe("https://photos.test/renewed-1"));
    await failToLoad();
  };

  beforeEach(() => {
    let links = 0;
    mockFindPhoto.mockImplementation(() => Promise.resolve(renewed(++links)));
    mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" })]));
  });

  test("says so instead of asking for a look, and a tap loads it with a new link", async () => {
    await renderWithClient(<ReportCheckScreen />);
    await failForGood();

    expect(await screen.findByText("Didn’t load. Tap to try again.")).toBeOnTheScreen();
    expect(screen.queryByText("Tap to look")).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Remove the photo" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Keep it, it’s fine" })).toBeEnabled();

    await userEvent
      .setup()
      .press(screen.getByRole("imagebutton", { name: "The reported photo didn’t load. Tap to try again." }));
    expect((await photo()).props.source[0].uri).toBe("https://photos.test/renewed-2");
    expect((await photo()).props.blurRadius).toBe(40);
    expect(screen.getByText("Tap to look")).toBeOnTheScreen();
  });

  test("says so after a tap to look too, and stays in the clear once it loads", async () => {
    await renderWithClient(<ReportCheckScreen />);
    const user = userEvent.setup();
    await user.press(await screen.findByRole("imagebutton", { name: "The reported photo, blurred. Tap to look." }));
    await failForGood();

    await user.press(await screen.findByText("Didn’t load. Tap to try again."));
    expect((await photo()).props.blurRadius).toBe(0);
  });
});

test("10.10 a frame with Everglow tells organizers no more than that", async () => {
  mockListReports.mockImplementation(() => listed([report({ queue: "PLATFORM" })]));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByRole("header", { name: "Photo 2 · reported" })).toBeOnTheScreen();
  expect(screen.getByText(/Everglow’s safety team/)).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Remove the photo" })).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Ok" }));
  expect(mockRouter.back).toHaveBeenCalled();
});

test("10.8 counts only what organizers can decide, lists the rest last, and names someone who left", async () => {
  mockParams.mockReturnValue({ id: "event-1" });
  mockListReports.mockImplementation(() =>
    listed([
      report({ queue: "PLATFORM" }),
      report({ targetType: "MEMBER", photoId: null, reportedUserId: "u-gone", reason: "SPAM" }),
    ]),
  );
  await renderWithClient(<ReportsScreen />);

  expect(await screen.findByRole("header", { name: "1 to check in your event." })).toBeOnTheScreen();
  // Everglow's come last, under their own heading, whichever is newest.
  expect(screen.getByRole("header", { name: "With Everglow" })).toBeOnTheScreen();
  expect(screen.getAllByRole("button", { name: /report ·/ }).map((row) => row.props.accessibilityLabel)).toEqual([
    "Someone who left, 1 report · spam",
    "Photo 2 · by Marcus, 1 report · nudity",
  ]);
});

test("10.8 a list that is only for organizers says why, without a Try again that can't help", async () => {
  mockParams.mockReturnValue({ id: "event-1" });
  mockListReports.mockRejectedValue(createApiError("Only organizers", { status: 403, code: "ORGANIZER_ONLY" }));
  await renderWithClient(<ReportsScreen />);

  expect(await screen.findByText("Only organizers can do that.")).toBeOnTheScreen();
  expect(screen.getByText("Didn’t load")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
});

test("10.8 a list that fails to load says why, and tries again", async () => {
  mockParams.mockReturnValue({ id: "event-1" });
  mockListReports.mockRejectedValueOnce(createApiError("Server error", { status: 500 }));
  mockListReports.mockImplementation(() => listed([]));
  await renderWithClient(<ReportsScreen />);

  await userEvent.setup().press(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("header", { name: "Nothing to check in your event." })).toBeOnTheScreen();
});

test("10.8 the spinner is for a pull: a reload nobody asked for shows what is new without it", async () => {
  mockParams.mockReturnValue({ id: "event-1" });
  mockListReports.mockImplementation(() => listed([]));
  const client = newClient();
  await renderWithClient(<ReportsScreen />, client);
  await screen.findByRole("header", { name: "Nothing to check in your event." });
  const spins = () => screen.getByTestId("reports-refresh").props.refreshing as boolean;

  const answers: (() => void)[] = [];
  const slowly = () => new Promise((resolve) => answers.push(() => resolve(listed([report()]))));
  mockListReports.mockImplementation(slowly);
  await act(async () => void client.invalidateQueries());
  await waitFor(() => expect(answers).toHaveLength(2));
  await act(() => new Promise((told) => setTimeout(told, 20)));
  expect(spins()).toBe(false);
  await act(async () => answers.forEach((answer) => answer()));
  expect(await screen.findByRole("header", { name: "1 to check in your event." })).toBeOnTheScreen();

  mockListReports.mockImplementation(slowly);
  await fireEvent(screen.getByTestId("reports-refresh"), "refresh");
  expect(spins()).toBe(true);
});

test("10.9 a report the organizer filed is decided through another one on the photo", async () => {
  const own = report();
  const other = report();
  mockListReports.mockImplementation(() => listed([own, other]));
  mockResolve
    .mockRejectedValueOnce(createApiError("Own", { status: 403, code: "CANNOT_RESOLVE_OWN_REPORT" }))
    .mockResolvedValueOnce({ data: { data: report({ status: "ACTIONED" }), meta: {} } });
  await renderWithClient(<ReportCheckScreen />);

  await removeTheFrame();

  await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
  expect(mockResolve.mock.calls.map(([options]) => options.path.reportId)).toEqual([own.id, other.id]);
});

test("a photo that can't be shown leaves only its report to close, with no empty frame", async () => {
  mockParams.mockReturnValue({ id: "event-1", key: "frame:photo-deleted" });
  mockListReports.mockImplementation(() => listed([report({ photoId: "photo-deleted", reason: "SPAM" })]));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByText("This photo can’t be shown.")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Remove the photo" })).not.toBeOnTheScreen();
  expect(screen.queryByText("When")).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Close the report" }));
  await waitFor(() => expect(mockResolve).toHaveBeenCalled());
  expect(mockResolve.mock.calls[0][0].body.action).toBe("DISMISS");
});

test("someone who left has no empty picture, and their reports can only be closed", async () => {
  mockParams.mockReturnValue({ id: "event-1", key: "person:u-gone" });
  const gone = { targetType: "MEMBER", photoId: null, reportedUserId: "u-gone", reason: "SPAM" } as const;
  mockListReports.mockImplementation(() => listed([report(gone), report(gone)]));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByRole("button", { name: "Close the reports" })).toBeOnTheScreen();
  expect(screen.getByText("Someone who left")).toBeOnTheScreen();
  expect(screen.queryByTestId("report-check-picture")).not.toBeOnTheScreen();
});

describe("people loaded before someone joined", () => {
  /** The app's own client: a list loaded a moment ago isn't loaded again just because a page opens. */
  const clientFromBefore = () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: 60_000, gcTime: Infinity },
        mutations: { retry: false, gcTime: 0 },
      },
    });
    client.setQueryData(eventsKeys.participants("event-1"), [mockParticipants[0]]);
    return client;
  };
  const aboutMarcus = { targetType: "MEMBER", photoId: null, reason: "SPAM" } as const;
  let answer: () => void;

  beforeEach(() => {
    mockPeopleWait = new Promise((resolve) => (answer = resolve));
  });
  afterEach(() => {
    mockPeopleFail = false;
    mockPeopleWait = Promise.resolve();
  });

  test.each([
    { what: "a new guest", key: "person:u-marcus", of: aboutMarcus, keep: /^Keep them/ },
    {
      what: "a new guest's photo",
      key: "frame:photo-144",
      of: { reason: "SPAM" } as const,
      keep: /^Keep/,
    },
  ])("$what: waits for the people, then offers all there is to do", async ({ key, of, keep }) => {
    mockParams.mockReturnValue({ id: "event-1", key });
    mockListReports.mockImplementation(() => listed([report(of)]));
    const client = clientFromBefore();
    await renderWithClient(<ReportCheckScreen />, client);
    // All but the people are there.
    await waitFor(() => expect(client.isFetching()).toBe(1));

    expect(screen.getByLabelText("Loading")).toBeOnTheScreen();
    expect(screen.getAllByRole("button")).toHaveLength(1); // Back

    await act(async () => answer());
    expect(await screen.findByRole("button", { name: "Remove Marcus from the event" })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: keep })).toBeOnTheScreen();
    expect(screen.getByText("Marcus Bell")).toBeOnTheScreen();
  });

  test("a failed try says so and tries again, and doesn't take them for gone", async () => {
    mockParams.mockReturnValue({ id: "event-1", key: "person:u-marcus" });
    mockListReports.mockImplementation(() => listed([report(aboutMarcus)]));
    mockPeopleFail = true;
    answer();
    await renderWithClient(<ReportCheckScreen />, clientFromBefore());

    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByRole("button", { name: "Close the report" })).not.toBeOnTheScreen();
    expect(screen.getByRole("header", { name: "Reports" })).toBeOnTheScreen();

    mockPeopleFail = false;
    await userEvent.setup().press(retry);
    expect(await screen.findByRole("button", { name: "Remove Marcus from the event" })).toBeOnTheScreen();
  });

  test("without a network it says so, and doesn't take them for gone", async () => {
    mockParams.mockReturnValue({ id: "event-1", key: "person:u-marcus" });
    const client = clientFromBefore();
    client.setQueryData(moderationKeys.reports("event-1", "OPEN"), [report(aboutMarcus)]);
    client.setQueryData(eventsKeys.detail("event-1"), mockEvent);
    onlineManager.setOnline(false);
    try {
      await renderWithClient(<ReportCheckScreen />, client);

      expect(await screen.findByRole("button", { name: "Try again" })).toBeOnTheScreen();
      expect(screen.queryByRole("button", { name: "Close the report" })).not.toBeOnTheScreen();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  test("someone who isn't there after that either has left", async () => {
    mockParams.mockReturnValue({ id: "event-1", key: "person:u-gone" });
    mockListReports.mockImplementation(() => listed([report({ ...aboutMarcus, reportedUserId: "u-gone" })]));
    answer();
    await renderWithClient(<ReportCheckScreen />, clientFromBefore());

    expect(await screen.findByRole("button", { name: "Close the report" })).toBeOnTheScreen();
  });

  test("the list names them", async () => {
    mockParams.mockReturnValue({ id: "event-1" });
    mockListReports.mockImplementation(() => listed([report(aboutMarcus)]));
    answer();
    await renderWithClient(<ReportsScreen />, clientFromBefore());

    expect(await screen.findByText("Marcus Bell")).toBeOnTheScreen();
  });
});

test("a serious report still goes to Everglow when the photo or the person is gone", async () => {
  mockParams.mockReturnValue({ id: "event-1", key: "frame:photo-deleted" });
  mockListReports.mockImplementation(() => listed([report({ photoId: "photo-deleted" })]));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByRole("button", { name: "Send to Everglow" })).toBeOnTheScreen();
  expect(screen.getByText("If you send it to Everglow, their safety team decides.")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Close the report" })).not.toBeOnTheScreen();
});

test("10.8 when Everglow can't be reached, the list says so", async () => {
  mockParams.mockReturnValue({ id: "event-1" });
  mockListReports.mockRejectedValue(createConnectionError(new Error("Network request failed")));
  await renderWithClient(<ReportsScreen />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t reach Everglow. Try again in a moment.");
});

test("10.9 a report that can't load isn't called handled", async () => {
  mockListReports.mockRejectedValue(createConnectionError(new Error("Network request failed")));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t reach Everglow. Try again in a moment.");
  expect(screen.queryByText("Already handled.")).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Keep it, it’s fine" })).not.toBeOnTheScreen();
});

test("10.9 a report that fails to load says so in place and tries again", async () => {
  mockListReports.mockRejectedValueOnce(createApiError("Server error", { status: 500 }));
  mockListReports.mockImplementation(() => listed([report()]));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByText("Didn’t load")).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("button", { name: "Remove the photo" })).toBeOnTheScreen();
});

test("10.9 a decision made elsewhere leaves nothing to do here", async () => {
  mockListReports.mockImplementation(() =>
    listed([report({ status: "ACTIONED", resolvedAt: new Date().toISOString() })]),
  );
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByText("Already handled.")).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Ok" }));
  expect(mockRouter.back).toHaveBeenCalled();
});

test("10.9 removing the frame waits for the confirm", async () => {
  mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" })]));
  await renderWithClient(<ReportCheckScreen />);
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Remove the photo" }));
  expect(await screen.findByRole("header", { name: "Delete this photo for everyone?" })).toBeOnTheScreen();
  expect(mockResolve).not.toHaveBeenCalled();

  await user.press(screen.getByRole("button", { name: "Keep it" }));
  expect(mockResolve).not.toHaveBeenCalled();
});

test("removing the person after the people list failed to reload asks about their other photos without a number", async () => {
  mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" })]));
  await renderWithClient(<ReportCheckScreen />);
  const remove = await screen.findByRole("button", { name: "Remove Marcus from the event" });
  mockPeopleFail = true;
  try {
    // Coming back to the app loads the lists again.
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await userEvent.setup().press(remove);

    expect(await screen.findByRole("header", { name: "What about their other photos?" })).toBeOnTheScreen();
  } finally {
    mockPeopleFail = false;
    focusManager.setFocused(undefined);
  }
});

test("10.9 removing the person confirms on 11.4's slip and sends what happens to their photos", async () => {
  mockParticipants[1] = { ...mockParticipants[1], photoCount: 4 };
  mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" })]));
  await renderWithClient(<ReportCheckScreen />);
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Remove Marcus from the event" }));
  expect(await screen.findByRole("header", { name: "What about their 3 other photos?" })).toBeOnTheScreen();
  expect(screen.getByText("The reported photo is removed either way.")).toBeOnTheScreen();
  expect(mockResolve).not.toHaveBeenCalled();

  await user.press(screen.getByRole("radio", { name: /Delete them too/ }));
  await user.press(screen.getByRole("button", { name: "Remove Marcus" }));

  await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
  expect(mockResolve).toHaveBeenCalledWith(
    expect.objectContaining({ body: { action: "REMOVE_MEMBER", photos: "DELETE" } }),
  );
});

test.each([
  ["an open", { galleryState: "OPEN" }, /^They leave the event now, .* Organizers can let them back in from People\.$/],
  [
    "a closed",
    { galleryState: "CLOSED" },
    /^They leave the event now, .* The event has closed, so they can’t join again\.$/,
  ],
  // People doesn't list who to let back in until the hold ends.
  ["an on-hold", { status: "UNDER_REVIEW" }, /^They leave the event now, and the reported photo is removed\.$/],
] as const)("in %s event, removing the person says whether they can come back", async (_, state, body) => {
  Object.assign(mockEvent, state);
  mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" })]));
  await renderWithClient(<ReportCheckScreen />);
  await userEvent.setup().press(await screen.findByRole("button", { name: "Remove Marcus from the event" }));

  expect(await screen.findByText(body)).toBeOnTheScreen();
});

test.each([
  ["under review", { status: "UNDER_REVIEW" }, /^They leave the event now, .* Their other photos stay in the event\.$/],
  [
    "ended and under review",
    { status: "UNDER_REVIEW", deactivatedAt: "2026-10-30T10:00:00.000Z" },
    /^They leave the event now, .* Their other photos stay in the event\.$/,
  ],
  ["closed", { galleryState: "CLOSED" }, null],
] as const)(
  "in an event that is %s, removing the person doesn't offer to delete their photos",
  async (_, state, line) => {
    const before = { ...mockEvent };
    Object.assign(mockEvent, state);
    mockParticipants[1] = { ...mockParticipants[1], photoCount: 4 };
    mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" })]));
    try {
      await renderWithClient(<ReportCheckScreen />);
      const user = userEvent.setup();
      await user.press(await screen.findByRole("button", { name: "Remove Marcus from the event" }));

      expect(await screen.findByRole("header", { name: "Remove Marcus?" })).toBeOnTheScreen();
      expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
      expect(screen.queryAllByText(/photos stay/)).toHaveLength(line ? 1 : 0);
      if (line) expect(screen.getByText(line)).toBeOnTheScreen();

      await user.press(screen.getByRole("button", { name: "Remove Marcus" }));
      await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
      expect(mockResolve).toHaveBeenCalledWith(
        expect.objectContaining({ body: { action: "REMOVE_MEMBER", photos: "KEEP" } }),
      );
    } finally {
      Object.assign(mockEvent, before);
    }
  },
);

test("a serious report is sent to Everglow, not kept", async () => {
  mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" }), report({ reason: "VIOLENCE" })]));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByRole("button", { name: "Send to Everglow" })).toBeOnTheScreen();
  expect(
    screen.getByText("If you send it to Everglow, their safety team decides. The photo stays hidden until then."),
  ).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Keep it, it’s fine" })).not.toBeOnTheScreen();
});

test("the line about Everglow stays above the buttons instead of scrolling away", async () => {
  mockListReports.mockImplementation(() => listed([report({ reason: "VIOLENCE" })]));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByText(/^If you send it to Everglow/)).toBeOnTheScreen();
  expect(within(screen.getByTestId("report-check-page")).queryByText(/^If you send it/)).not.toBeOnTheScreen();
});

test.each([
  { theirs: 1, ours: 1, button: "Close the report", line: "1 report is with Everglow. They decide that one." },
  { theirs: 2, ours: 1, button: "Close the report", line: "2 reports are with Everglow. They decide those." },
  { theirs: 1, ours: 2, button: "Close the reports", line: "1 report is with Everglow. They decide that one." },
])(
  "with $theirs already at Everglow and $ours here, only ours can be closed",
  async ({ theirs, ours, button, line }) => {
    const own = Array.from({ length: ours }, () => report({ reason: "SPAM" }));
    const moved = Array.from({ length: theirs }, () => report({ reason: "SPAM", queue: "PLATFORM" }));
    mockListReports.mockImplementation(() => listed([...own, ...moved]));
    await renderWithClient(<ReportCheckScreen />);

    expect(await screen.findByText(line)).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Keep it, it’s fine" })).not.toBeOnTheScreen();
    await userEvent.setup().press(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(mockResolve.mock.calls.map(([options]) => options.path.reportId)).toEqual([own[0].id]);
  },
);

test("a serious report still here is sent to Everglow, also when another one already is there", async () => {
  mockListReports.mockImplementation(() =>
    listed([report({ reason: "VIOLENCE" }), report({ reason: "SPAM", queue: "PLATFORM" })]),
  );
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByRole("button", { name: "Send to Everglow" })).toBeOnTheScreen();
  expect(screen.getByText(/^If you send it to Everglow/)).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: /^Close the report/ })).not.toBeOnTheScreen();
  expect(screen.queryByText(/They decide that one/)).not.toBeOnTheScreen();
});

test("a person with ordinary reports can be kept", async () => {
  mockParams.mockReturnValue({ id: "event-1", key: "person:u-marcus" });
  mockListReports.mockImplementation(() => listed([report({ targetType: "MEMBER", photoId: null, reason: "SPAM" })]));
  await renderWithClient(<ReportCheckScreen />);

  await userEvent.setup().press(await screen.findByRole("button", { name: "Keep them, it’s fine" }));
  await waitFor(() => expect(mockResolve).toHaveBeenCalled());
  expect(mockResolve.mock.calls[0][0].body.action).toBe("DISMISS");
});

test("10.9 Keep on an ordinary report has no note", async () => {
  mockListReports.mockImplementation(() => listed([report({ reason: "SPAM" })]));
  await renderWithClient(<ReportCheckScreen />);

  expect(await screen.findByRole("button", { name: "Keep it, it’s fine" })).toBeOnTheScreen();
  expect(screen.queryByText(/send it to Everglow/)).not.toBeOnTheScreen();
});

test("10.8 reads every page of open reports, and only recent ones for Done", async () => {
  mockParams.mockReturnValue({ id: "event-1" });
  const pages = 7;
  mockListReports.mockImplementation(({ query }: { query: { status?: string; cursor?: string } }) => {
    if (query.status !== "OPEN") {
      return listed([report({ status: "ACTIONED", resolvedAt: new Date().toISOString() })]);
    }
    const page = Number(query.cursor ?? 0);
    return Promise.resolve({
      data: {
        data: {
          items: [report({ photoId: `photo-old-${page}`, reason: "SPAM" })],
          nextCursor: page + 1 < pages ? String(page + 1) : null,
        },
        meta: {},
      },
    });
  });
  await renderWithClient(<ReportsScreen />);

  expect(await screen.findByRole("header", { name: `${pages} to check in your event.` })).toBeOnTheScreen();
  expect(screen.getByText("Done · 1 this week")).toBeOnTheScreen();
  const openCalls = mockListReports.mock.calls.filter(([options]) => options.query.status === "OPEN");
  expect(openCalls).toHaveLength(pages);
});

test("two quick taps decide once", async () => {
  mockListReports.mockImplementation(() => listed([report()]));
  mockResolve.mockReturnValue(new Promise(() => {}));
  await renderWithClient(<ReportCheckScreen />);
  await pressTwice(await screen.findByRole("button", { name: "Send to Everglow" }));
  await waitFor(() => expect(mockResolve).toHaveBeenCalled());
  expect(mockResolve).toHaveBeenCalledTimes(1);
});
