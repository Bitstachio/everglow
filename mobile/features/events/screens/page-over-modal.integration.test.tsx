import { goBack, openOver, renderRoutes } from "@/testing/render-routes";
import { act, screen, userEvent, waitFor } from "@testing-library/react-native";
import type { Href } from "expo-router";
import Share from "react-native-share";
import { buildEvent, buildParticipant, buildPhoto } from "../testing/fixtures";
import EventDetailScreen from "./event-detail-screen";
import EventPeopleScreen from "./event-people-screen";

const daysFromNow = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
const mockEvent = buildEvent({
  id: "event-1",
  galleryState: "OPEN",
  accessLevel: "ORGANIZER",
  galleryOpensAt: daysFromNow(-2),
  galleryClosesAt: daysFromNow(20),
});
const mockParticipants = [
  buildParticipant({ userId: "me", accessLevel: "ORGANIZER" }),
  buildParticipant({
    userId: "grace",
    name: "Grace Hopper",
    username: "grace",
    accessLevel: "PARTICIPANT",
    photoCount: 3,
  }),
];
const mockPhotos = [buildPhoto({ addedById: "me", createdAt: daysFromNow(-1) })];
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: () => Promise.resolve({ data: { data: mockEvent } }),
  eventsControllerGetParticipants: () => Promise.resolve({ data: { data: mockParticipants } }),
  eventsControllerListBans: () => Promise.resolve({ data: { data: { items: [], nextCursor: null } } }),
  blocksControllerList: () => Promise.resolve({ data: { data: [] } }),
  photosControllerListPhotos: () => Promise.resolve({ data: { data: { items: mockPhotos, nextCursor: null } } }),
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
jest.mock("../api/save-event-photos", () => ({
  ...jest.requireActual<object>("../api/save-event-photos"),
  prepareSharedPhotos: () => Promise.resolve([{ uri: "file:///photo.jpg" }]),
}));
jest.mock("react-native-share", () => ({ __esModule: true, default: { open: jest.fn() } }));
jest.mock("expo-media-library", () => ({}));
jest.mock("expo-localization", () => ({
  getLocales: () => [{ languageTag: "en-CA" }],
  getCalendars: () => [{ timeZone: "America/Toronto" }],
}));

const Blank = () => null;
const open = async (page: Href) => {
  await renderRoutes(
    { index: Blank, "events/[id]/index": EventDetailScreen, "events/[id]/people": EventPeopleScreen, other: Blank },
    "/",
  );
  await openOver(page);
};

test("an open photo makes way for a page opened from a notification, and is there again after Back", async () => {
  await open("/events/event-1");
  await userEvent.setup().press(await screen.findByLabelText(/^Photo 1/));
  expect(screen.getByTestId("photo-viewer-dialog")).toBeOnTheScreen();

  await openOver("/other");
  expect(screen.queryByTestId("photo-viewer-dialog", { includeHiddenElements: true })).toBeNull();

  await goBack();
  expect(screen.getByTestId("photo-viewer-dialog")).toBeOnTheScreen();
});

test("a photo being shared stays until the share sheet has answered, and then makes way", async () => {
  let answer = (_: { success: boolean }) => {};
  jest.mocked(Share.open).mockReturnValue(new Promise((resolve) => (answer = resolve as typeof answer)));
  await open("/events/event-1");
  const user = userEvent.setup();
  await user.press(await screen.findByLabelText(/^Photo 1/));
  await user.press(screen.getByRole("button", { name: "Share" }));
  await waitFor(() => expect(Share.open).toHaveBeenCalled());

  await openOver("/other");
  expect(screen.getByTestId("photo-viewer-dialog", { includeHiddenElements: true })).toBeTruthy();

  await act(async () => answer({ success: true }));
  expect(screen.queryByTestId("photo-viewer-dialog", { includeHiddenElements: true })).toBeNull();
});

test("what was chosen about someone's photos is still chosen after Back", async () => {
  await open("/events/event-1/people");
  const user = userEvent.setup();
  const askAboutGrace = async () => {
    await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
    await user.press(await screen.findByRole("button", { name: /^Remove/ }));
  };
  await askAboutGrace();
  await user.press(await screen.findByRole("radio", { name: /^Delete/ }));

  await openOver("/other");
  expect(screen.queryByRole("radio", { includeHiddenElements: true })).toBeNull();

  await goBack();
  expect(screen.getByRole("radio", { name: /^Delete/ })).toBeChecked();

  // Asked again, it starts from keeping them.
  await user.press(screen.getByRole("button", { name: "Cancel" }));
  await askAboutGrace();
  expect(await screen.findByRole("radio", { name: /^Keep/ })).toBeChecked();
});
