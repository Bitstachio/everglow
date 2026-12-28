import { goBack, openOver, pathInFront, renderRoutes, settle } from "@/testing/render-routes";
import { act, screen, userEvent, waitFor } from "@testing-library/react-native";
// eslint-disable-next-line no-restricted-imports
import { Alert } from "react-native";
import { createApiError, createConnectionError } from "@/lib/api/errors";
import { buildEvent, buildParticipant, buildPhoto, deferred } from "@/features/events/testing/fixtures";
import type { ReportResponseDto } from "../types";
import ReportCheckScreen from "./report-check-screen";
import ReportScreen from "./report-screen";

const mockReportEvent = jest.fn();
const mockResolve = jest.fn();
const mockEvent = buildEvent({ id: "event-1" });
const mockParticipants = [
  buildParticipant({ userId: "u-organizer", name: "Sam Rivera", username: "sam" }),
  buildParticipant({ userId: "u-marcus", name: "Marcus Bell", username: "marcus", accessLevel: "PARTICIPANT" }),
];
const mockPhotos = [buildPhoto({ id: "photo-1", addedById: "u-marcus" })];
const mockReport: ReportResponseDto = {
  id: "report-1",
  eventId: "event-1",
  targetType: "PHOTO",
  photoId: "photo-1",
  reportedUserId: "u-marcus",
  reason: "SPAM",
  note: null,
  status: "OPEN",
  queue: "ORGANIZERS",
  resolvedAt: null,
  createdAt: "2026-10-30T10:00:00.000Z",
};
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: () => Promise.resolve({ data: { data: mockEvent } }),
  eventsControllerGetParticipants: () => Promise.resolve({ data: { data: mockParticipants } }),
  photosControllerListPhotos: () => Promise.resolve({ data: { data: { items: mockPhotos, nextCursor: null } } }),
  reportsControllerListReports: () => Promise.resolve({ data: { data: { items: [mockReport], nextCursor: null } } }),
  reportsControllerReportEvent: () => mockReportEvent(),
  reportsControllerResolveReport: () => mockResolve(),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: "u-organizer" } }) }));
// The real router reads the safe area through its context, which the shared native mocks leave out.
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("react-native-worklets", () => jest.requireActual("react-native-worklets/src/mock"));
jest.mock("expo-localization", () => ({
  getLocales: () => [{ languageTag: "en-CA" }],
  getCalendars: () => [{ timeZone: "America/Toronto" }],
}));

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const noAnswer = createConnectionError(new Error("timeout"));
const down = createApiError("down", { status: 500 });

const Blank = () => null;
const routes = {
  "events/index": Blank,
  "events/[id]/index": Blank,
  "events/[id]/reports": Blank,
  "events/[id]/report": ReportScreen,
  "events/[id]/report-check": ReportCheckScreen,
};

beforeEach(() => {
  mockReportEvent.mockReset();
  mockResolve.mockReset();
  alert.mockClear();
});

describe("a report that is sent late", () => {
  const send = async () => {
    const answer = deferred<unknown>();
    mockReportEvent.mockReturnValueOnce(answer.promise);
    await renderRoutes(routes, "/events/event-1");
    await openOver("/events/event-1/report");
    const user = userEvent.setup();
    await user.press(await screen.findByRole("checkbox", { name: "Spam or a scam" }));
    await user.press(screen.getByRole("button", { name: "Send report" }));
    await waitFor(() => expect(mockReportEvent).toHaveBeenCalledTimes(1));
    return answer;
  };

  test("leaves an event opened over it in front, and closes once it is back", async () => {
    const answer = await send();
    await openOver("/events/other");
    await act(async () => answer.resolve({ data: { data: {} } }));
    await settle();
    expect(pathInFront()).toBe("/events/other");

    await goBack();
    expect(pathInFront()).toBe("/events/event-1");
  });

  // Never what or who was reported: other people may be looking on.
  test.each([
    ["a server error", down, ["Your report wasn’t sent", "Try again."]],
    [
      "no answer",
      noAnswer,
      ["We couldn’t confirm your report was sent", "Check your connection. If you can still report it, send it again."],
    ],
    [
      "the daily limit, and when they can report again",
      createApiError("limit", { status: 429, code: "REPORT_DAILY_LIMIT_REACHED" }),
      [
        "Your report wasn’t sent",
        "You've sent all the reports you can in this event today. Try again tomorrow. You can still report a child at risk or an intimate image.",
      ],
    ],
    [
      "a refusal, whose reason stays private",
      createApiError("gone", { status: 409, code: "REPORT_RECENTLY_DISMISSED" }),
      ["Your report wasn’t sent", undefined],
    ],
  ])("after going back, one message tells of %s", async (_case, error, words) => {
    const answer = await send();
    await goBack();
    await act(async () => answer.reject(error));
    await settle();
    expect(alert.mock.calls).toEqual([words]);
    expect(pathInFront()).toBe("/events/event-1");
  });

  test("with the page open, no answer is said there, and it can be sent again", async () => {
    const answer = await send();
    await act(async () => answer.reject(noAnswer));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t confirm it was sent. Check your connection. If you can still report it, send it again.",
    );
    expect(alert).not.toHaveBeenCalled();
    mockReportEvent.mockResolvedValueOnce({ data: { data: {} } });
    await userEvent.setup().press(screen.getByRole("button", { name: "Send report" }));
    await settle();
    expect(mockReportEvent).toHaveBeenCalledTimes(2);
    expect(pathInFront()).toBe("/events/event-1");
  });
});

describe("a decision that is answered late", () => {
  const decide = async () => {
    const answer = deferred<unknown>();
    mockResolve.mockReturnValueOnce(answer.promise);
    await renderRoutes(routes, "/events/event-1");
    await openOver("/events/event-1/reports");
    await openOver("/events/event-1/report-check?key=frame:photo-1");
    await userEvent.setup().press(await screen.findByRole("button", { name: "Keep it, it’s fine" }));
    await waitFor(() => expect(mockResolve).toHaveBeenCalledTimes(1));
    return answer;
  };
  const decided = { data: { data: { ...mockReport, status: "DISMISSED" } } };

  test("goes back no further once the report was left", async () => {
    const answer = await decide();
    await goBack();
    await act(async () => answer.resolve(decided));
    await settle();
    expect(pathInFront()).toBe("/events/event-1/reports");
  });

  test("leaves an event opened over it in front, and goes back to the reports after", async () => {
    const answer = await decide();
    await openOver("/events/other");
    await act(async () => answer.resolve(decided));
    await settle();
    expect(pathInFront()).toBe("/events/other");

    await goBack();
    expect(pathInFront()).toBe("/events/event-1/reports");
  });

  test.each([
    ["a server error", down, [["Your decision wasn’t saved", "Try again."]]],
    [
      "no answer",
      noAnswer,
      [["We couldn’t confirm your decision was saved", "Check your connection, then look at the event again."]],
    ],
    [
      "a refusal, without its reason",
      createApiError("changed", { status: 409, code: "CHANGED_SINCE_SHOWN" }),
      [["Your decision wasn’t saved", undefined]],
    ],
    ["a report that was already decided", createApiError("done", { status: 409, code: "REPORT_ALREADY_RESOLVED" }), []],
    ["an event they can't open any more", createApiError("no", { status: 403, code: "FORBIDDEN" }), []],
  ])("after going back: %s", async (_case, error, messages) => {
    const answer = await decide();
    await goBack();
    await act(async () => answer.reject(error));
    await settle();
    expect(alert.mock.calls).toEqual(messages);
    expect(pathInFront()).toBe("/events/event-1/reports");
  });

  test("with the page open, no answer is said there", async () => {
    const answer = await decide();
    await act(async () => answer.reject(noAnswer));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t confirm it was saved. Check your connection.",
    );
    expect(alert).not.toHaveBeenCalled();
  });
});
