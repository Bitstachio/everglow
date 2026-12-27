import { NOTICE_MS } from "@/hooks/use-notice";
import { renderRoutes } from "@/testing/render-routes";
import { act, screen } from "@testing-library/react-native";
import { router } from "expo-router";
import { buildEvent, buildParticipant } from "../testing/fixtures";
import EventDetailScreen from "./event-detail-screen";

const mockEvent = buildEvent({ id: "event-1", galleryState: "OPEN", accessLevel: "ORGANIZER" });
const mockParticipants = [buildParticipant({ userId: "me", accessLevel: "ORGANIZER" })];
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: () => Promise.resolve({ data: { data: mockEvent } }),
  eventsControllerGetParticipants: () => Promise.resolve({ data: { data: mockParticipants } }),
  photosControllerListPhotos: () => Promise.resolve({ data: { data: { items: [], nextCursor: null } } }),
  reportsControllerListReports: () => Promise.resolve({ data: { data: { items: [], nextCursor: null } } }),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));
jest.mock("@/features/notifications/lib/push", () => ({
  readPushPermission: () => Promise.resolve({ granted: true, canAskAgain: false }),
}));
// The real router reads the safe area through its context, which the shared native mocks leave out.
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("react-native-worklets", () => jest.requireActual("react-native-worklets/src/mock"));
jest.mock("react-native-share", () => ({ __esModule: true, default: { open: jest.fn() } }));
jest.mock("expo-media-library", () => ({}));
jest.mock("expo-localization", () => ({
  getLocales: () => [{ languageTag: "en-CA" }],
  getCalendars: () => [{ timeZone: "America/Toronto" }],
}));

const Blank = () => null;

const pass = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

/** The event as a sent report leaves it: back in front, with its note. */
const sendReport = async () => {
  await renderRoutes(
    {
      "events/[id]/index": EventDetailScreen,
      "events/[id]/people": Blank,
      "events/[id]/report": Blank,
    },
    "/events/event-1",
  );
  await screen.findByText(mockEvent.title);
  jest.useFakeTimers();
  await act(async () => router.push("/events/event-1/report"));
  await act(async () => router.dismissTo({ pathname: "/events/[id]", params: { id: "event-1", reported: "frame" } }));
  expect(await screen.findByText("Report sent")).toBeOnTheScreen();
};

afterEach(() => jest.useRealTimers());

test("the note about a sent report goes after a few seconds", async () => {
  await sendReport();

  await pass(NOTICE_MS);

  expect(screen.queryByText("Report sent")).not.toBeOnTheScreen();
});

test("the note has gone on the way back when another screen was opened before it went", async () => {
  await sendReport();
  await act(async () => router.push("/events/event-1/people"));
  await pass(NOTICE_MS);

  await act(async () => router.back());
  await pass(100);

  expect(screen.getByText(mockEvent.title)).toBeOnTheScreen();
  expect(screen.queryByText("Report sent")).not.toBeOnTheScreen();
});
