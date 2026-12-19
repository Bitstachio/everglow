import { goBack, openOver, pathInFront, renderRoutes, settle } from "@/testing/render-routes";
import { act, screen, userEvent, waitFor } from "@testing-library/react-native";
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
  eventTitle: "Sam & Jo’s wedding",
  targetType: "PHOTO",
  photoId: "photo-1",
  reportedUserId: "u-marcus",
  reason: "SPAM",
  note: null,
  status: "OPEN",
  queue: "ORGANIZERS",
  closedReason: null,
  closedByRole: null,
  resolvedById: null,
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
});
