import "@/testing/photo-cropper-mock";
// The integration harness supplies the real data provider.
// eslint-disable-next-line no-restricted-imports
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiError } from "@/lib/api/errors";
import { I18nProvider } from "@/providers/i18n-provider";
import { act, fireEvent, screen, userEvent, waitFor } from "@testing-library/react-native";
import { router, Stack, usePathname } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
// Observe the native alert boundary without replacing screen hooks.
// eslint-disable-next-line no-restricted-imports
import { Alert, Text, type AlertButton } from "react-native";
// Home reads the list the create must refresh.
// eslint-disable-next-line no-restricted-imports
import { useEventsQuery } from "../api/queries";
import { buildEvent, deferred } from "../testing/fixtures";
import NewEventScreen from "./new-event-screen";

const mockCreate = jest.fn();
const mockFindAll = jest.fn();
const mockConfirmCover = jest.fn();
let mockActiveEvents = 0;
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerCreate: (...args: unknown[]) => mockCreate(...args),
  eventsControllerFindAll: (...args: unknown[]) => mockFindAll(...args),
  eventsControllerCreateCoverUploadUrl: () => Promise.resolve({ data: { data: {} } }),
  eventsControllerConfirmCoverUpload: (...args: unknown[]) => mockConfirmCover(...args),
  usersControllerGetMyLimits: () =>
    Promise.resolve({
      data: {
        data: {
          plan: "FREE",
          limits: { activeEvents: 2 },
          usage: { activeEvents: mockActiveEvents },
          nextClosingEvent: null,
          newEvent: {
            plan: "FREE",
            galleryWindowOptions: [3, 7, 14, 30],
            defaultGalleryWindowDays: 14,
            latestDate: "2099-11-01",
          },
        },
      },
    }),
}));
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
jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: () => Promise.resolve({ granted: true }),
  launchImageLibraryAsync: () =>
    Promise.resolve({ canceled: false, assets: [{ uri: "file://picked.heic", width: 4032, height: 3024 }] }),
}));
jest.mock("../lib/cover-image", () => ({
  COVER_ASPECT: [16, 9],
  prepareCoverImage: () => Promise.resolve({ uri: "file://cover.jpg", contentType: "image/jpeg" }),
}));
jest.mock("@/lib/api/upload-file", () => ({ uploadFile: () => Promise.resolve({ uploadId: "upload-1" }) }));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});

/** Stands in for Home: the names on its real list. */
const Home = () => {
  const { data } = useEventsQuery("user-1");
  return <Text>{`Home: ${(data ?? []).map((event) => event.title).join(", ")}`}</Text>;
};

const Path = () => <Text testID="path">{usePathname()}</Text>;
/** The screen in front. */
const pathname = () => screen.getByTestId("path").props.children as string;

const created = buildEvent({ id: "roll-1", title: "Nadia turns 30" });

/** The new event form over Home, on the real router. */
const renderForm = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const Layout = () => (
    <I18nProvider>
      <QueryClientProvider client={client}>
        <Stack screenOptions={{ headerShown: false }} />
        <Path />
      </QueryClientProvider>
    </I18nProvider>
  );
  await renderRouter(
    {
      _layout: Layout,
      "events/index": Home,
      "events/create": NewEventScreen,
      "events/[id]/index": () => <Text>An event</Text>,
      "events/[id]/invite": () => <Text>The invite</Text>,
    },
    { initialUrl: "/events" },
  );
  // renderRouter turns fake timers on; userEvent and React Query need the real ones.
  jest.useRealTimers();
  await act(async () => router.push("/events/create"));
};

/** The form with an event on its way to the API. */
const renderCreating = async ({ withCover = false } = {}) => {
  await renderForm();
  await screen.findByText("Duration");
  const user = userEvent.setup();
  if (withCover) {
    await user.press(screen.getByRole("button", { name: "Add a cover" }));
    const buttons = alert.mock.calls[0][2] as AlertButton[];
    await act(async () => buttons.find((button) => button.text === "Choose from Photos")?.onPress?.());
    await user.press(await screen.findByRole("button", { name: "Use" }));
    await screen.findByRole("button", { name: "Change the cover" });
    alert.mockClear();
  }
  await user.paste(screen.getByLabelText("Event name"), "Nadia turns 30");
  const answer = deferred<unknown>();
  mockCreate.mockReturnValueOnce(answer.promise);
  await user.press(screen.getByRole("button", { name: "Create the event" }));
  await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
  return { user, answer };
};

const leave = async (user: ReturnType<typeof userEvent.setup>) => {
  await act(async () => router.back());
  await user.press(await screen.findByRole("button", { name: "Leave" }));
  await waitFor(() => expect(pathname()).toBe("/events"));
};

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

beforeEach(() => {
  alert.mockClear();
  mockActiveEvents = 0;
  mockCreate.mockReset();
  mockFindAll.mockReset().mockResolvedValue({ data: { data: [] } });
  mockConfirmCover.mockReset().mockResolvedValue({ data: { data: created } });
});

test("opens the invite when the event is created while its form is open", async () => {
  const { answer } = await renderCreating();

  await act(async () => answer.resolve({ data: { data: created } }));

  await waitFor(() => expect(pathname()).toBe("/events/roll-1/invite"));
});

test("stays on Home, and lists the event, when it is created after the form was left", async () => {
  const { user, answer } = await renderCreating();
  await leave(user);
  mockFindAll.mockResolvedValue({ data: { data: [created] } });

  await act(async () => answer.resolve({ data: { data: created } }));

  expect(await screen.findByText("Home: Nadia turns 30")).toBeOnTheScreen();
  await settle();
  expect(pathname()).toBe("/events");
});

test("doesn't open the invite over an event opened from a notification meanwhile", async () => {
  const { answer } = await renderCreating();
  await act(async () => router.push("/events/other"));

  await act(async () => answer.resolve({ data: { data: created } }));

  await settle();
  expect(pathname()).toBe("/events/other");
});

test("says nothing when the create fails after the form was left", async () => {
  const { user, answer } = await renderCreating();
  await leave(user);

  await act(async () => answer.reject(createApiError("Network unavailable")));

  await settle();
  expect(pathname()).toBe("/events");
  expect(screen.queryByText("Network unavailable")).not.toBeOnTheScreen();
  expect(alert).not.toHaveBeenCalled();
});

test("still adds the cover after the form was left, and says nothing when that fails", async () => {
  mockConfirmCover.mockRejectedValue(createApiError("Down", { status: 500 }));
  const { user, answer } = await renderCreating({ withCover: true });
  await leave(user);

  await act(async () => answer.resolve({ data: { data: created } }));

  await waitFor(() => expect(mockConfirmCover).toHaveBeenCalledTimes(1));
  await settle();
  expect(alert).not.toHaveBeenCalled();
  expect(pathname()).toBe("/events");
});

test("at the limit, two quick taps on an open event open it once", async () => {
  mockActiveEvents = 2;
  mockFindAll.mockResolvedValue({
    data: { data: [buildEvent({ id: "party", title: "Party", galleryState: "OPEN" })] },
  });
  await renderForm();
  const card = await screen.findByRole("button", { name: /^Party/ });

  // Both taps land before React draws the first one, as on a busy phone.
  await act(async () => {
    void fireEvent.press(card);
    void fireEvent.press(card);
  });
  await settle();
  expect(pathname()).toBe("/events/party");

  await act(async () => router.back());
  await settle();
  expect(pathname()).toBe("/events/create");
});
