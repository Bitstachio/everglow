import { MaxTextScale } from "@/constants/text-scale";
import { mockSafeAreaInsets, mockSharePhotos } from "../testing/native-mocks";
// The integration harness supplies the real data provider and observes native services.
// eslint-disable-next-line no-restricted-imports
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, userEvent, waitFor, within } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";
// eslint-disable-next-line no-restricted-imports
import { AccessibilityInfo, Alert, BackHandler, Dimensions } from "react-native";
import { State } from "react-native-gesture-handler";
import { fireGestureHandler, getByGestureTestId } from "react-native-gesture-handler/jest-utils";
import EventDetailScreen from "./event-detail-screen";
import { PAGE_GAP } from "../components/photo-viewer/paging";
import { buildEvent, buildParticipant, buildPhoto, deferred } from "../testing/fixtures";
// Seed and inspect caches at the integration boundary.
// eslint-disable-next-line no-restricted-imports
import { eventsKeys } from "../api/keys";
// eslint-disable-next-line no-restricted-imports -- only its shape, for the cache.
import type { Gallery } from "../api/gallery";
// eslint-disable-next-line no-restricted-imports -- joins as the join page does, on the same client.
import { useJoinEventMutation } from "../api/mutations";
import { moderationKeys } from "@/features/moderation/api/keys";
import { takeLeftEvent } from "../lib/left-event";
// eslint-disable-next-line no-restricted-imports -- what the app starts with the account
import { watchCachedPhotos } from "../api/watch-cached-photos";
import { savePhotoList } from "../lib/saved-photo-lists";
import { NOTICE_MS } from "@/hooks/use-notice";
import { savedLink } from "@/lib/saved-link";
import {
  createApiError,
  createConnectionError,
  createSignInCheckError,
  getErrorMessage,
  toApiError,
} from "@/lib/api/errors";
import { pinDate } from "@/testing/pin-date";
import { pressTwice } from "@/testing/press-twice";
import { missingPicture } from "@/testing/picture-errors";
import UploadsScreen from "./uploads-screen";
import { addToQueue, activateUploadQueues, getQueue, OFFLINE_QUEUE_LIMIT } from "../lib/upload-queue";
import { runAccountCleared } from "@/lib/account-cleared";
import { makeQueryClient } from "@/lib/query/client";

const mockFindOne = jest.fn();
const mockListPhotos = jest.fn();
const mockGetParticipants = jest.fn();
const mockLeave = jest.fn();
const mockDeactivate = jest.fn();
const mockRemoveEvent = jest.fn();
const mockDismissAll = jest.fn();
const mockDismissTo = jest.fn();
const mockRemoveParticipant = jest.fn();
const mockCreateUploadUrls = jest.fn();
const mockConfirmUploads = jest.fn();
const mockFileSize = jest.fn();
const mockUploadAsync = jest.fn();
const mockUploadProgress = new Map<string, (progress: { bytesSent: number }) => void>();
const mockRemovePhoto = jest.fn();
const mockJoin = jest.fn();
const mockFindPhoto = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockPush = jest.fn();
const mockRequestLibraryPermission = jest.fn();
const mockLaunchLibrary = jest.fn();
const mockRequestMediaPermission = jest.fn();
const mockCreateAsset = jest.fn();
const mockDownloadFile = jest.fn();
const mockDeleteDownload = jest.fn();
const mockVisits = new Map<string, string>();

let mockUser: { id: string } | null = { id: "user-1" };
let mockParams: { id: string | string[]; arrival?: string; place?: string; reported?: string; resume?: string } = {
  id: "event-1",
};
let mockUploadsFocused = true;
/** The event's open reports. */
let mockReports: object[] = [];
/** False while another screen covers this one. */
let mockInFront = true;

const mockOpenBrowser = jest.fn();
jest.mock("expo-web-browser", () => ({ openBrowserAsync: (url: string) => mockOpenBrowser(url) }));

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
const mockBlock = jest.fn().mockResolvedValue({});
const mockUnblock = jest.fn().mockResolvedValue({});
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: (...args: unknown[]) => mockFindOne(...args),
  eventsControllerGetParticipants: (...args: unknown[]) => mockGetParticipants(...args),
  eventsControllerLeave: (...args: unknown[]) => mockLeave(...args),
  eventsControllerDeactivate: (...args: unknown[]) => mockDeactivate(...args),
  eventsControllerRemove: (...args: unknown[]) => mockRemoveEvent(...args),
  eventsControllerRemoveParticipant: (...args: unknown[]) => mockRemoveParticipant(...args),
  photosControllerListPhotos: (...args: unknown[]) => mockListPhotos(...args),
  photosControllerCreateUploadUrls: (...args: unknown[]) => mockCreateUploadUrls(...args),
  photosControllerConfirmUploads: (...args: unknown[]) => mockConfirmUploads(...args),
  photosControllerRemove: (...args: unknown[]) => mockRemovePhoto(...args),
  eventsControllerJoin: (...args: unknown[]) => mockJoin(...args),
  photosControllerFindOne: (...args: unknown[]) => mockFindPhoto(...args),
  reportsControllerListReports: () => Promise.resolve({ data: { data: { items: mockReports, nextCursor: null } } }),
  blocksControllerBlock: (...args: unknown[]) => mockBlock(...args),
  blocksControllerUnblock: (...args: unknown[]) => mockUnblock(...args),
}));
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: mockUser }) }));
const mockNavigation = {
  isFocused: () => mockInFront,
  setParams: (params: Partial<typeof mockParams>) => {
    mockParams = { ...mockParams, ...params };
  },
};
jest.mock("expo-router", () => ({
  router: { setParams: jest.fn(), dismissTo: (...args: unknown[]) => mockDismissTo(...args) },
  useRouter: () => ({
    back: mockBack,
    replace: mockReplace,
    navigate: mockPush,
    dismissAll: mockDismissAll,
    canGoBack: () => true,
    setParams: (params: Partial<typeof mockParams>) => {
      mockParams = { ...mockParams, ...params };
    },
  }),
  useLocalSearchParams: () => mockParams,
  useNavigation: () => mockNavigation,
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    const focused = mockUploadsFocused;
    useEffect(() => {
      if (focused) return callback();
    }, [callback, focused]);
  },
}));
jest.mock("expo-secure-store", () => ({
  getItem: (key: string) => mockVisits.get(key) ?? null,
  setItem: (key: string, value: string) => mockVisits.set(key, value),
}));
jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: (...args: unknown[]) => mockRequestLibraryPermission(...args),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchLibrary(...args),
}));
jest.mock("expo-media-library", () => ({
  requestPermissionsAsync: (...args: unknown[]) => mockRequestMediaPermission(...args),
  Asset: { create: (...args: unknown[]) => mockCreateAsset(...args) },
  // SDK 57's root export warns and throws; do not hide that incompatibility in tests.
  createAssetAsync: () => {
    throw new Error("Use Asset.create instead");
  },
}));
jest.mock("../lib/upload-queue-storage", () => ({
  retainUploadFiles: async (_userId: string, items: unknown[]) => items,
  persistUploadQueues: jest.fn(),
  restoreUploadQueues: () => new Map(),
  releaseUploadFile: jest.fn(),
  removeUploadStorage: jest.fn(),
  noteOpenPick: jest.fn(),
  forgetOpenPick: jest.fn(),
}));
const mockSavedLists = new Map<string, string>();
jest.mock("expo-file-system", () => ({
  Paths: { cache: "file://cache" },
  // `new File(uri)` for the size of a picked photo; `File.downloadFileAsync` to save one.
  File: Object.assign(
    jest.fn().mockImplementation((folder: string | { uri: string }, filename?: string) => {
      const start = typeof folder === "string" ? folder : folder.uri;
      const uri = filename ? `${start}/${filename}` : start;
      const file = { uri, size: mockFileSize(uri) };
      if (start !== "file://cache/photo-lists") return file;
      return {
        ...file,
        exists: mockSavedLists.has(uri),
        textSync: () => mockSavedLists.get(uri),
        write: (text: string) => mockSavedLists.set(uri, text),
        delete: () => mockSavedLists.delete(uri),
      };
    }),
    { downloadFileAsync: (...args: unknown[]) => mockDownloadFile(...args) },
  ),
  // The one folder this phone has: the saved photo lists.
  Directory: jest.fn((parent: string, name: string) => {
    if (name !== "photo-lists") throw new Error("No such folder");
    return { uri: `${parent}/${name}`, create: () => {} };
  }),
  // The PUT of each photo to storage.
  UploadTask: jest
    .fn()
    .mockImplementation(
      (file: { uri: string }, url: string, options: { onProgress: (progress: { bytesSent: number }) => void }) => {
        mockUploadProgress.set(file.uri, options.onProgress);
        return { uploadAsync: () => mockUploadAsync(file.uri, url) };
      },
    ),
  UploadType: { BINARY_CONTENT: 0 },
}));
// What keeps the screen on right now.
const mockAwake = new Set<string>();
jest.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: async (tag: string) => void mockAwake.add(tag),
  deactivateKeepAwake: async (tag: string) => void mockAwake.delete(tag),
}));
let mockConnectionListener: ((state: { isConnected: boolean }) => void) | null = null;
jest.mock("@react-native-community/netinfo", () => ({
  addEventListener: (listener: (state: { isConnected: boolean }) => void) => {
    mockConnectionListener = listener;
    return () => undefined;
  },
  fetch: async () => ({ isConnected: true, isInternetReachable: true }),
}));
// Every time a tile in the grid renders or is built anew, by its label.
const mockTileRenders: string[] = [];
const mockTileMounts: string[] = [];
const mockTick = jest.fn(() => Promise.resolve());
const mockLift = jest.fn(() => Promise.resolve());
jest.mock("expo-haptics", () => ({
  selectionAsync: () => mockTick(),
  impactAsync: () => mockLift(),
  ImpactFeedbackStyle: { Light: "light" },
}));
jest.mock("@/components/ui/photo-tile", () => {
  const actual = jest.requireActual<typeof import("@/components/ui/photo-tile")>("@/components/ui/photo-tile");
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  return {
    ...actual,
    PhotoTile: (props: import("react").ComponentProps<typeof actual.PhotoTile>) => {
      mockTileRenders.push(props.accessibilityLabel);
      // Once per mount, with the label it had then.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      useEffect(() => void mockTileMounts.push(props.accessibilityLabel), []);
      return <actual.PhotoTile {...props} />;
    },
  };
});
// 06.6 asks about notes only while the system hasn't asked; most tests here are past that.
const mockReadPushPermission = jest.fn();
jest.mock("@/features/notifications/lib/push", () => ({
  readPushPermission: (...args: unknown[]) => mockReadPushPermission(...args),
}));

const DAY = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;
const fromNow = (ms: number) => new Date(Date.now() + ms).toISOString();

/** Holds a photo and chooses Select, then waits until its preview has gone. */
const holdAndSelect = async (user: ReturnType<typeof userEvent.setup>, photo: ReturnType<typeof screen.getByRole>) => {
  await user.longPress(photo);
  await user.press(within(screen.getByTestId("hold-preview")).getByRole("button", { name: "Select" }));
  await waitFor(() => expect(screen.queryByTestId("hold-preview")).not.toBeOnTheScreen());
};

/** The API's answer to someone who isn't in the event (403), or about one that's gone (404). */
const refusalOf = (status: number) =>
  createApiError("Refused", { status, code: status === 403 ? "FORBIDDEN" : "NOT_FOUND" });

const clients: QueryClient[] = [];

type DetailSeed = {
  event?: ReturnType<typeof buildEvent>;
  photos?: ReturnType<typeof buildPhoto>[];
  participants?: ReturnType<typeof buildParticipant>[];
  /** How the people list answers, instead of with `participants`. */
  people?: () => Promise<unknown>;
  /** What the roll reads as when it's fetched again. */
  refetched?: ReturnType<typeof buildEvent>;
  /** The first page of photos fails with this. */
  photosError?: unknown;
  /** The people haven't loaded. */
  peopleMissing?: boolean;
  /** When Home was last answered: now, unless the app was closed since. */
  answeredAt?: number;
  /** Another client than the test one, such as the app's own. */
  client?: QueryClient;
};

const openEvent = (overrides: Parameters<typeof buildEvent>[0] = {}) =>
  buildEvent({ galleryOpensAt: fromNow(-2 * DAY), galleryClosesAt: fromNow(23 * DAY), ...overrides });

/** The top bar's title while photos are being selected. */
const SELECTING = /^(\d+ selected|Select photos)$/;

const organizer = buildParticipant();
const participant = buildParticipant({ userId: "user-2", name: "Grace Hopper", accessLevel: "PARTICIPANT" });
const viewer = buildParticipant({ userId: "user-3", name: "Kim Lee", accessLevel: "VIEWER" });
const coOrganizer = buildParticipant({ userId: "user-4", name: "Sam Rivera", accessLevel: "ORGANIZER" });

const mockDetailResponses = ({
  event = openEvent(),
  photos = [],
  participants = [organizer],
  people,
  photosError,
}: DetailSeed = {}) => {
  mockFindPhoto.mockImplementation(async ({ path }: { path: { photoId: string } }) => ({
    data: { data: photos.find((photo) => photo.id === path.photoId) ?? buildPhoto({ id: path.photoId }) },
  }));
  mockFindOne.mockResolvedValue({ data: { data: event } });
  if (photosError) mockListPhotos.mockRejectedValue(photosError);
  else mockListPhotos.mockResolvedValue({ data: { data: { items: photos, nextCursor: null } } });
  mockGetParticipants.mockResolvedValue({ data: { data: participants } });
  if (people) mockGetParticipants.mockImplementation(people);
};

const renderScreen = async (seed: DetailSeed = {}) => {
  const client =
    seed.client ??
    new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
    });
  clients.push(client);
  // As the API answers: the caller's own role, and how many photos there are.
  const caller = (seed.participants ?? [organizer]).find((member) => member.userId === mockUser?.id);
  const { photoCount, ...details } = seed.event ?? openEvent();
  const event = {
    ...details,
    accessLevel: caller?.accessLevel ?? details.accessLevel,
    photoCount: photoCount === 0 ? (seed.photos?.length ?? 0) : photoCount,
  };
  mockDetailResponses({ ...seed, event });
  if (seed.peopleMissing) mockGetParticipants.mockReturnValue(new Promise(() => {}));
  if (seed.refetched) {
    mockFindOne.mockResolvedValueOnce({ data: { data: event } }).mockResolvedValue({ data: { data: seed.refetched } });
  }
  client.setQueryData(eventsKeys.list("user-1"), [event], { updatedAt: seed.answeredAt });
  await render(
    <QueryClientProvider client={client}>
      <EventDetailScreen />
    </QueryClientProvider>,
  );
  return client;
};

const IMAGE_BYTES = "image-bytes";
/** The key each picked photo carries; a new random one per pick. */
const REQUEST_KEY = expect.stringMatching(/^[0-9a-f-]{36}$/);

/** Each save downloads to a temporary file of its own, numbered after the photo's id. */
const temporaryFile = (photoId: string, suffix = "jpg") =>
  expect.stringMatching(new RegExp(`^file://cache/everglow-${photoId}-\\d+\\.${suffix}$`));

const confirmAllReady = ({ body }: { body: { photoIds: string[] } }) =>
  Promise.resolve({ data: { data: body.photoIds.map((photoId) => ({ photoId, status: "READY" })) } });

/** One slot per declared file, numbered across batches. */
const mintSlotPerFile = () => {
  let minted = 0;
  return ({ body }: { body: { files: unknown[] } }) =>
    Promise.resolve({
      data: {
        data: body.files.map(() => {
          minted += 1;
          return { photoId: `photo-new-${minted}`, uploadUrl: `https://upload.example.com/${minted}` };
        }),
      },
    });
};

const pickPhotos = (count: number) =>
  mockLaunchLibrary.mockResolvedValue({
    canceled: false,
    assets: Array.from({ length: count }, (_, index) => ({ uri: `file://photo-${index}.jpg` })),
  });

const oneFrame = [buildPhoto({ createdAt: fromNow(-DAY) })];

/**
 * The native dismiss iOS sends once a sheet has gone. Read it before the press that closes the
 * sheet: on a slow computer the sheet can be off the page right after that press.
 */
const nativeDismissOf = (testID: string): (() => void) =>
  screen.getByTestId(testID, { includeHiddenElements: true }).props.onDismiss;

describe("a report that waits for the organizer", () => {
  const waiting = (overrides: object = {}) => ({
    id: "report-1",
    eventId: "event-1",
    targetType: "PHOTO",
    photoId: "photo-1",
    reportedUserId: "user-2",
    reason: "SPAM",
    note: null,
    status: "OPEN",
    queue: "ORGANIZERS",
    createdAt: "2026-09-20T12:00:00.000Z",
    updatedAt: "2026-09-20T12:00:00.000Z",
    ...overrides,
  });
  const dot = () => screen.queryByTestId("icon-button-dot", { includeHiddenElements: true });

  test("puts a dot on the menu button, says it aloud, and says it in yellow inside", async () => {
    mockReports = [waiting(), waiting({ id: "report-2", photoId: "photo-2" })];
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });

    const button = await screen.findByRole("button", { name: "Event menu, 2 reports to check" });
    expect(dot()).toBeOnTheScreen();
    await userEvent.setup().press(button);

    expect(screen.getByRole("button", { name: "Reports · 2 to check" })).toBeOnTheScreen();
    expect(screen.getByText("2 to check")).toHaveProp("className", expect.stringContaining("text-attention"));
  });

  test("goes with a pull to refresh once someone else has handled it", async () => {
    mockReports = [waiting()];
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });
    await screen.findByRole("button", { name: "Event menu, 1 report to check" });

    mockReports = [];
    await act(async () => screen.getByTestId("event-detail-refresh").props.onRefresh());

    expect(await screen.findByRole("button", { name: "Event menu" })).toBeOnTheScreen();
    expect(dot()).toBeNull();
  });

  test("goes when the reported photo is deleted from the page", async () => {
    mockReports = [waiting()];
    mockRemovePhoto.mockImplementation(() => {
      mockReports = [];
      return Promise.resolve({ data: undefined });
    });
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });
    await screen.findByRole("button", { name: "Event menu, 1 report to check" });

    const user = userEvent.setup();
    await user.press(await screen.findByLabelText("Photo 1, by You"));
    await user.press(screen.getByRole("button", { name: "Delete for everyone" }));
    await user.press(await screen.findByRole("button", { name: "Delete it" }));

    await waitFor(() => expect(mockRemovePhoto).toHaveBeenCalled());
    expect(await screen.findByRole("button", { name: "Event menu" })).toBeOnTheScreen();
  });

  test.each([
    ["with Everglow", [waiting({ queue: "PLATFORM" })]],
    ["already settled", [waiting({ status: "DISMISSED" })]],
  ])("isn't there for one %s", async (_, reports) => {
    mockReports = reports;
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));

    expect(await screen.findByRole("button", { name: "Reports" })).toBeOnTheScreen();
    expect(dot()).toBeNull();
  });

  /**
   * The report is on the phone from before, so the first picture of the menu button would already
   * have the dot if nothing held it back: there is no request to wait for.
   */
  const clientWithReport = () => {
    mockReports = [waiting()];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    client.setQueryData(moderationKeys.reports("event-1", "OPEN"), [waiting()]);
    return client;
  };

  test("never shows to a guest, whatever is kept from when they were an organizer", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ client: clientWithReport(), participants: [organizer, participant], photos: oneFrame });

    expect(await screen.findByRole("button", { name: /^Event menu/ })).toHaveAccessibleName("Event menu");
    expect(dot()).toBeNull();
  });

  test("never shows on a suspended event, whatever is kept from before", async () => {
    await renderScreen({
      client: clientWithReport(),
      event: { ...openEvent(), status: "SUSPENDED" },
      participants: [organizer, participant],
    });

    expect(await screen.findByRole("button", { name: /^Event menu/ })).toHaveAccessibleName("Event menu");
    expect(dot()).toBeNull();
  });
});

/** Save all, through the slip that asks whether to include the caller's own frames. */
const saveAll = async (user: ReturnType<typeof userEvent.setup>, { includeMine = true } = {}) => {
  await user.press(await screen.findByRole("button", { name: "Save all photos to your phone" }));
  const include = await screen.findByRole("checkbox", { name: /^Include \d+ you added$/ });
  if (includeMine) await user.press(include);
  const nativeDismiss = nativeDismissOf("save-event-dialog");
  await user.press(screen.getByRole("button", { name: /^Save \d+$/ }));
  await act(async () => nativeDismiss());
};

beforeEach(() => {
  mockSafeAreaInsets.mockReset();
  mockUser = { id: "user-1" };
  mockReports = [];
  mockAwake.clear();
  mockParams = { id: "event-1" };
  mockReadPushPermission.mockReset().mockResolvedValue("granted");
  mockUploadsFocused = true;
  mockInFront = true;
  mockVisits.clear();
  mockFindOne.mockReset();
  mockListPhotos.mockReset();
  mockGetParticipants.mockReset();
  mockLeave.mockReset().mockResolvedValue({});
  mockDeactivate.mockReset().mockResolvedValue({ data: { data: openEvent({ galleryState: "CLOSED" }) } });
  mockRemoveParticipant.mockReset().mockResolvedValue({});
  mockRemoveEvent.mockReset().mockResolvedValue({ data: undefined });
  mockDismissAll.mockReset();
  mockCreateUploadUrls.mockReset().mockResolvedValue({
    data: { data: [{ photoId: "photo-2", uploadUrl: "https://upload.example.com/slot" }] },
  });
  mockConfirmUploads.mockReset().mockImplementation(confirmAllReady);
  mockFileSize.mockReset().mockReturnValue(IMAGE_BYTES.length);
  mockUploadAsync.mockReset().mockResolvedValue({ status: 200, body: "", headers: {} });
  mockUploadProgress.clear();
  runAccountCleared("signedOut");
  activateUploadQueues("user-1", async () => undefined);
  mockConnectionListener?.({ isConnected: true });
  mockFindPhoto.mockClear();
  mockSharePhotos.mockClear();
  mockRemovePhoto.mockReset().mockResolvedValue({});
  mockFindPhoto.mockReset().mockImplementation(async ({ path }: { path: { photoId: string } }) => ({
    data: { data: buildPhoto({ id: path.photoId, url: `https://cdn.example.com/${path.photoId}?renewed` }) },
  }));
  mockBack.mockReset();
  mockReplace.mockReset();
  mockPush.mockReset();
  mockRequestLibraryPermission.mockReset();
  mockLaunchLibrary.mockReset().mockResolvedValue({
    canceled: false,
    assets: [{ uri: "file://photo.jpg", fileSize: 2048 }],
  });
  mockRequestMediaPermission.mockReset().mockResolvedValue({ status: "granted" });
  mockCreateAsset.mockReset().mockResolvedValue({});
  mockDeleteDownload.mockReset();
  mockDownloadFile.mockReset().mockImplementation(async (_url: string, destination: { uri: string }) => ({
    uri: destination.uri,
    delete: mockDeleteDownload,
  }));
  globalThis.fetch = jest.fn().mockResolvedValue({
    ok: true,
    blob: async () => new Blob([IMAGE_BYTES]),
  }) as typeof fetch;
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  clients.splice(0).forEach((client) => client.clear());
});

describe("upcoming (07.1, 07.2)", () => {
  const upcoming = () =>
    buildEvent({ galleryState: "UPCOMING", galleryOpensAt: fromNow(4 * DAY - 60_000), galleryClosesAt: null });

  test("an organizer sees the locked shutter and can Invite", async () => {
    await renderScreen({ event: upcoming() });

    expect(await screen.findByText("Weekend meetup")).toBeOnTheScreen();
    expect(screen.getByText(/Opens in/)).toHaveTextContent("Opens in 4 days");
    const shutter = screen.getByRole("button", { name: /Adding photos opens/ });
    expect(shutter).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Add photos" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Send the invite" })).not.toBeOnTheScreen();
    expect(mockListPhotos).not.toHaveBeenCalled();

    await userEvent.setup().press(screen.getByRole("button", { name: "Invite" }));
    expect(mockPush).toHaveBeenCalledWith("/events/event-1/invite");
  });

  test("unlocks the shutter when it opens while on screen", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({
      event: buildEvent({ galleryState: "UPCOMING", galleryOpensAt: fromNow(-1000), galleryClosesAt: null }),
      refetched: openEvent({ galleryOpensAt: fromNow(-1000) }),
      participants: [organizer, participant],
    });

    expect(await screen.findByRole("button", { name: "Add photos" })).toBeEnabled();
    expect(mockFindOne).toHaveBeenCalledTimes(2);
  });

  test("a participant finds the shutter locked until it opens", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ event: upcoming(), participants: [organizer, participant] });

    const shutter = await screen.findByRole("button", { name: /Adding photos opens/ });
    expect(shutter).toBeDisabled();
    expect(screen.getByText(/0.*\/ 3 GB/)).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Invite" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "People in this event" })).not.toBeOnTheScreen();
  });

  test("a viewer has no locked shutter before it opens", async () => {
    mockUser = { id: "user-3" };
    await renderScreen({
      event: buildEvent({
        galleryState: "UPCOMING",
        galleryOpensAt: fromNow(4 * DAY - 60_000),
        galleryClosesAt: null,
        usage: { members: 2, storageBytes: "0" },
      }),
      participants: [organizer, viewer],
    });

    expect(await screen.findByText("Weekend meetup")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /Adding photos opens/ })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Add photos" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Invite" })).not.toBeOnTheScreen();
    expect(screen.getByText(/0.*\/ 3 GB/)).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "2 people in the event" })).toBeOnTheScreen();
    expect(screen.queryByText("Viewer")).not.toBeOnTheScreen();
  });
});

describe("info bar roles (open and upcoming)", () => {
  const members = { members: 2, storageBytes: String(1.2 * 1024 ** 3) } as const;

  test.each([
    ["organizer", "user-1", organizer] as const,
    ["participant", "user-2", participant] as const,
    ["viewer", "user-3", viewer] as const,
  ])("%s sees storage and people on an open event", async (_role, userId, member) => {
    mockUser = { id: userId };
    await renderScreen({
      event: openEvent({ usage: members }),
      participants: [organizer, member.userId === organizer.userId ? participant : member],
      photos: oneFrame,
    });

    expect(await screen.findByText(/1\.2.*\/ 3 GB/)).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "2 people in the event" })).toBeOnTheScreen();
    expect(screen.queryByText("Viewer")).not.toBeOnTheScreen();
  });

  test.each([
    ["organizer", "user-1", organizer] as const,
    ["participant", "user-2", participant] as const,
    ["viewer", "user-3", viewer] as const,
  ])("%s sees storage and people on an upcoming event", async (_role, userId, member) => {
    mockUser = { id: userId };
    await renderScreen({
      event: buildEvent({
        galleryState: "UPCOMING",
        galleryOpensAt: fromNow(4 * DAY),
        galleryClosesAt: null,
        usage: members,
      }),
      participants: [organizer, member.userId === organizer.userId ? participant : member],
    });

    expect(await screen.findByText(/1\.2.*\/ 3 GB/)).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "2 people in the event" })).toBeOnTheScreen();
    expect(screen.getByText(/Opens in/)).toBeOnTheScreen();
    expect(screen.queryByText("Viewer")).not.toBeOnTheScreen();
  });
});

describe("under the event's name", () => {
  pinDate("2026-12-15T12:00:00.000Z");

  const windowed = {
    galleryOpensAt: new Date(2026, 10, 14, 12, 0).toISOString(),
    galleryClosesAt: new Date(2026, 10, 27, 12, 0).toISOString(),
    galleryWindowDays: 14,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  } as const;

  test("shows until the gallery closes, for organizers and participants", async () => {
    await renderScreen({ event: openEvent(windowed) });
    expect(await screen.findByText("Photos kept until Fri, 27 Nov")).toBeOnTheScreen();
    expect(screen.queryByText(/14 Nov|14 days/)).not.toBeOnTheScreen();

    await screen.unmount();
    mockUser = { id: "user-2" };
    await renderScreen({ event: openEvent(windowed), participants: [organizer, participant] });
    expect(await screen.findByText("Photos kept until Fri, 27 Nov")).toBeOnTheScreen();
  });

  test("names the event's last day, not the phone's, when the event is in another time zone", async () => {
    // 23:59 on the 27th in Nepal is already the 28th on clocks far east of it, and still the 27th west of it.
    await renderScreen({
      event: openEvent({ ...windowed, timezone: "Asia/Kathmandu", galleryClosesAt: "2026-11-27T18:14:59.999Z" }),
    });
    expect(await screen.findByText("Photos kept until Fri, 27 Nov")).toBeOnTheScreen();
  });

  test("says when an upcoming event opens and how long its photos stay", async () => {
    await renderScreen({
      event: buildEvent({ galleryState: "UPCOMING", ...windowed }),
    });
    expect(await screen.findByText("Opens Sat, 14 Nov · photos until Fri, 27 Nov")).toBeOnTheScreen();
    expect(await screen.findByText(/Opens in/)).toBeOnTheScreen();
  });

  test("an open-ended gallery has no close time under the name", async () => {
    await renderScreen({
      event: openEvent({
        galleryOpensAt: new Date(Date.UTC(2026, 10, 14, 12, 0)).toISOString(),
        galleryClosesAt: null,
        galleryWindowDays: null,
      }),
    });
    expect(await screen.findByTestId("event-stats")).toBeOnTheScreen();
    expect(screen.queryByText(/until /)).not.toBeOnTheScreen();
    expect(screen.queryByText("Sat, 14 Nov")).not.toBeOnTheScreen();
  });
});

describe("first visit after it opens", () => {
  test("someone who looked before it opened lands straight on the roll, shutter circled", async () => {
    mockVisits.set("event-visit.user-1.event-1", fromNow(-3 * DAY));
    await renderScreen();

    expect(await screen.findByText(/first photo’s yours|yours to start/)).toBeOnTheScreen();
    expect(screen.queryByTestId("event-opened")).not.toBeOnTheScreen();
    expect(screen.queryByText(/is open\./)).not.toBeOnTheScreen();
    await waitFor(() =>
      expect(new Date(mockVisits.get("event-visit.user-1.event-1")!).getTime()).toBeGreaterThan(Date.now() - 60_000),
    );
  });
});

describe("open (07.4–07.8)", () => {
  test("an empty roll points at the shutter", async () => {
    await renderScreen();
    expect(await screen.findByText(/first photo’s yours|yours to start/)).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Save all photos to your phone" })).toBeDisabled();
  });

  test("an organizer hears who took each frame without frame numbers on the tiles, sees their room, and can Invite", async () => {
    await renderScreen({
      event: openEvent({ usage: { members: 2, storageBytes: String(1.2 * 1024 ** 3) } }),
      participants: [
        { ...organizer, avatarUrl: "https://img/ada" },
        { ...participant, avatarUrl: "https://img/grace" },
      ],
      photos: [
        buildPhoto({ id: "photo-2", addedById: "user-2", createdAt: fromNow(-DAY) }),
        buildPhoto({ id: "photo-1", addedById: "user-1", createdAt: fromNow(-2 * DAY) }),
      ],
    });

    expect(await screen.findByLabelText("Photo 2, by Grace")).toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 1, by You")).toBeOnTheScreen();
    for (const label of ["Photo 2, by Grace", "Photo 1, by You"]) {
      const frame = within(screen.getByLabelText(label));
      // Credits live on the open photo; the grid tile only keeps the accessibility label.
      expect(frame.queryByText(/\S/, { includeHiddenElements: true })).toBeNull();
      expect(frame.queryByTestId("avatar-image", { includeHiddenElements: true })).toBeNull();
      expect(frame.queryByText(/^\d+$/, { includeHiddenElements: true })).toBeNull();
    }
    expect(screen.getByText(/1\.2.*\/ 3 GB/)).toBeOnTheScreen();
    expect(screen.getByText(/23 days.*left/)).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Add photos" })).toBeEnabled();

    await userEvent.setup().press(screen.getByRole("button", { name: "Invite" }));
    expect(mockPush).toHaveBeenCalledWith("/events/event-1/invite");
  });

  test("a frame kept by a deleted account names them in its label; a departed member's stays unsigned", async () => {
    await renderScreen({
      event: openEvent(),
      participants: [organizer],
      photos: [
        buildPhoto({ id: "photo-2", addedById: null, createdAt: fromNow(-DAY) }),
        buildPhoto({ id: "photo-1", addedById: "departed", createdAt: fromNow(-2 * DAY) }),
      ],
    });

    const kept = within(await screen.findByLabelText("Photo 2, by Deleted account"));
    expect(kept.queryByText(/\S/, { includeHiddenElements: true })).toBeNull();
    expect(kept.queryByTestId("deleted-avatar", { includeHiddenElements: true })).toBeNull();
    expect(kept.queryByTestId("avatar-image", { includeHiddenElements: true })).toBeNull();
    const departed = within(screen.getByLabelText("Photo 1"));
    expect(departed.queryByText(/\S/, { includeHiddenElements: true })).toBeNull();
    expect(departed.queryByTestId("deleted-avatar", { includeHiddenElements: true })).toBeNull();
  });

  test("counts the frames on hand when the roll comes without a photo count", async () => {
    // An API from before the roll carried `photoCount` leaves it out.
    const fromOlderApi = openEvent();
    Reflect.deleteProperty(fromOlderApi, "photoCount");
    await renderScreen({ event: fromOlderApi, photos: oneFrame });

    expect(await screen.findByLabelText("1 photo")).toBeOnTheScreen();
    expect(screen.getByText("(1)")).toBeOnTheScreen();
    expect(screen.queryByText(/NaN/)).toBeNull();
    expect(screen.getByRole("button", { name: "Save all photos to your phone" })).toBeEnabled();
  });

  test("Filter narrows the gallery to one uploader and clears back to everyone", async () => {
    const ada = buildPhoto({ id: "photo-ada", addedById: "user-1", createdAt: fromNow(-DAY) });
    const grace = buildPhoto({ id: "photo-grace", addedById: "user-2", createdAt: fromNow(-2 * DAY) });
    await renderScreen({
      event: openEvent({ photoCount: 2 }),
      participants: [
        { ...organizer, photoCount: 1 },
        { ...participant, photoCount: 1 },
      ],
      photos: [ada, grace],
    });

    expect(await screen.findByLabelText("Photo 2, by You")).toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 1, by Grace")).toBeOnTheScreen();

    // After the first page, respond to filtered queries with that person's frames.
    mockListPhotos.mockImplementation(async ({ query }: { query?: { addedById?: string | string[] } }) => {
      const ids = Array.isArray(query?.addedById) ? query.addedById : query?.addedById ? [query.addedById] : [];
      const items =
        ids.includes("user-2") && ids.length === 1
          ? [grace]
          : ids.includes("user-1") && ids.length === 1
            ? [ada]
            : [ada, grace];
      return { data: { data: { items, nextCursor: null } } };
    });

    const user = userEvent.setup();
    await user.press(screen.getByTestId("gallery-filter"));
    expect(await screen.findByTestId("gallery-filters-sheet")).toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: /Added by/ }));
    expect(await screen.findByTestId("gallery-filters-added-by-sheet")).toBeOnTheScreen();
    await user.press(screen.getByRole("checkbox", { name: /Filter by Grace Hopper, 1 photo/ }));
    await user.press(screen.getByRole("button", { name: "Done" }));
    await user.press(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() =>
      expect(mockListPhotos).toHaveBeenCalledWith(
        expect.objectContaining({ query: expect.objectContaining({ addedById: ["user-2"] }) }),
      ),
    );
    expect(await screen.findByLabelText("Photo 1, by Grace")).toBeOnTheScreen();
    expect(screen.queryByLabelText(/by You/)).not.toBeOnTheScreen();
    expect(screen.getByTestId("gallery-filter")).toBeSelected();
    // The header has no room for "Filter", but always says that one is on.
    expect(within(screen.getByTestId("gallery-filter")).getByText("On")).toBeOnTheScreen();
    // Without a limit, the largest text sizes break "Photos" inside the word.
    // The count beside it stops at the same size, or it would take the row from the buttons.
    for (const words of ["Photos", "(1)"]) {
      expect(screen.getByText(words)).toHaveProp("maxFontSizeMultiplier", MaxTextScale.titleRow);
    }
    expect(screen.getByLabelText("1 photo")).toBeOnTheScreen();

    await user.press(screen.getByTestId("gallery-filter"));
    await user.press(screen.getByRole("button", { name: "Reset" }));
    await user.press(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Photo 2, by You")).toBeOnTheScreen();
      expect(screen.getByLabelText("Photo 1, by Grace")).toBeOnTheScreen();
    });
    expect(screen.queryByText("On")).not.toBeOnTheScreen();
  });

  const filterByGrace = async () => {
    const user = userEvent.setup();
    await user.press(screen.getByTestId("gallery-filter"));
    await user.press(await screen.findByRole("button", { name: /Added by/ }));
    await user.press(await screen.findByRole("checkbox", { name: /Filter by Grace Hopper/ }));
    await user.press(screen.getByRole("button", { name: "Done" }));
    await user.press(screen.getByRole("button", { name: "Apply" }));
    return user;
  };

  const bothPhotos = [
    buildPhoto({ id: "photo-ada", addedById: "user-1" }),
    buildPhoto({ id: "photo-grace", addedById: "user-2" }),
  ];
  const bothPeople = [
    { ...organizer, photoCount: 1 },
    { ...participant, photoCount: 1 },
  ];

  test("the photos stay while a filter's own load, but a tap on one that may go does nothing", async () => {
    await renderScreen({ participants: bothPeople, photos: bothPhotos });
    await screen.findByLabelText("Photo 2, by You");
    const filtered = deferred<unknown>();
    mockListPhotos.mockReturnValue(filtered.promise);
    const user = await filterByGrace();

    expect(screen.getByLabelText("Photo 2, by You")).toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 1, by Grace")).toBeOnTheScreen();
    expect(screen.queryByTestId("screen-state-loading")).not.toBeOnTheScreen();
    expect(within(screen.getByTestId("gallery-section-header")).getByLabelText("Loading")).toBeOnTheScreen();
    await user.press(screen.getByLabelText("Photo 2, by You"));
    expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Select" })).toBeDisabled();

    await act(async () => filtered.resolve({ data: { data: { items: [bothPhotos[1]], nextCursor: null } } }));
    await waitFor(() => expect(screen.queryByLabelText(/by You/)).not.toBeOnTheScreen());
    expect(screen.getByRole("button", { name: "Select" })).toBeEnabled();
    expect(screen.getByLabelText("Photo 1, by Grace")).toBeOnTheScreen();
    expect(screen.getByLabelText("1 photo")).toBeOnTheScreen();
  });

  test("a filter applied offline says so instead of showing photos that may not match", async () => {
    await renderScreen({ participants: bothPeople, photos: bothPhotos });
    await screen.findByLabelText("Photo 2, by You");
    await act(async () => onlineManager.setOnline(false));
    try {
      await filterByGrace();
      expect(await screen.findByText("No connection")).toBeOnTheScreen();
      expect(screen.queryByLabelText(/by You/)).not.toBeOnTheScreen();
      expect(screen.queryByText("No matching photos.")).not.toBeOnTheScreen();
    } finally {
      mockListPhotos.mockResolvedValue({ data: { data: { items: [bothPhotos[1]], nextCursor: null } } });
      await act(async () => onlineManager.setOnline(true));
    }
    expect(await screen.findByLabelText("Photo 1, by Grace")).toBeOnTheScreen();
  });

  test("an empty person filter shows a clear empty state", async () => {
    await renderScreen({
      event: openEvent({ photoCount: 1 }),
      participants: [
        { ...organizer, photoCount: 1 },
        { ...participant, photoCount: 1 },
      ],
      photos: [buildPhoto({ addedById: "user-1" })],
    });

    expect(await screen.findByTestId("gallery-filter")).toBeOnTheScreen();

    mockListPhotos.mockImplementation(async ({ query }: { query?: { addedById?: string | string[] } }) => ({
      data: {
        data: {
          items: query?.addedById ? [] : [buildPhoto({ addedById: "user-1" })],
          nextCursor: null,
        },
      },
    }));

    const user = userEvent.setup();
    await user.press(screen.getByTestId("gallery-filter"));
    await user.press(await screen.findByRole("button", { name: /Added by/ }));
    await user.press(await screen.findByRole("checkbox", { name: /Filter by Grace Hopper, 1 photo/ }));
    await user.press(screen.getByRole("button", { name: "Done" }));
    await user.press(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByText("No matching photos.")).toBeOnTheScreen();
    // The same filter would return the same nothing, so there is no retry here.
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByLabelText(/by You/)).toBeOnTheScreen();
  });

  test("a filter that fails to load says so, with Try again and Clear filters", async () => {
    await renderScreen({
      event: openEvent({ photoCount: 2 }),
      participants: [
        { ...organizer, photoCount: 1 },
        { ...participant, photoCount: 1 },
      ],
      photos: [buildPhoto({ addedById: "user-1" })],
    });

    expect(await screen.findByTestId("gallery-filter")).toBeOnTheScreen();

    const grace = buildPhoto({ id: "photo-2", addedById: "user-2" });
    let failFiltered = true;
    mockListPhotos.mockImplementation(async ({ query }: { query?: { addedById?: string | string[] } }) => {
      if (query?.addedById && failFiltered) throw createApiError("Server error", { code: "INTERNAL", status: 500 });
      return {
        data: { data: { items: query?.addedById ? [grace] : [buildPhoto({ addedById: "user-1" })], nextCursor: null } },
      };
    });

    const user = userEvent.setup();
    await user.press(screen.getByTestId("gallery-filter"));
    await user.press(await screen.findByRole("button", { name: /Added by/ }));
    await user.press(await screen.findByRole("checkbox", { name: /Filter by Grace Hopper, 1 photo/ }));
    await user.press(screen.getByRole("button", { name: "Done" }));
    await user.press(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load the photos. Try again.");
    expect(screen.queryByText("No matching photos.")).not.toBeOnTheScreen();
    // How many there are isn't known, so no number is given.
    expect(screen.getByLabelText("Photos")).toBeOnTheScreen();
    expect(screen.queryByLabelText(/^\d+ photos?$/)).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeOnTheScreen();
    failFiltered = false;
    await user.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText(/by Grace/)).toBeOnTheScreen();
    expect(screen.queryByText("Couldn’t load the photos. Try again.")).not.toBeOnTheScreen();
    expect(screen.getByLabelText("1 photo")).toBeOnTheScreen();
  });

  test("Clear filters after a filter that failed brings every photo back", async () => {
    await renderScreen({ participants: bothPeople, photos: bothPhotos });
    await screen.findByLabelText("Photo 2, by You");
    mockListPhotos.mockImplementation(async ({ query }: { query?: { addedById?: string | string[] } }) => {
      if (query?.addedById) throw createApiError("Server error", { code: "INTERNAL", status: 500 });
      return { data: { data: { items: bothPhotos, nextCursor: null } } };
    });
    const user = await filterByGrace();
    await screen.findByText("Couldn’t load the photos. Try again.");

    await user.press(screen.getByRole("button", { name: "Clear filters" }));

    expect(await screen.findByLabelText("Photo 2, by You")).toBeOnTheScreen();
    expect(screen.queryByText("Couldn’t load the photos. Try again.")).not.toBeOnTheScreen();
  });

  test("an empty filter that couldn't be refreshed shows in its own Try again that it is trying", async () => {
    await renderScreen({ participants: bothPeople, photos: bothPhotos });
    await screen.findByLabelText("Photo 2, by You");
    const none = { data: { data: { items: [], nextCursor: null } } };
    mockListPhotos.mockResolvedValue(none);
    const user = await filterByGrace();
    await screen.findByText("No matching photos.");
    mockListPhotos.mockRejectedValue(createApiError("Server error", { code: "INTERNAL", status: 500 }));
    await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");
    await screen.findByRole("button", { name: "Try again" });

    const again = deferred<unknown>();
    mockListPhotos.mockReturnValue(again.promise);
    await user.press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeBusy());
    expect(screen.getAllByLabelText("Loading")).toHaveLength(1);

    await act(async () => again.resolve(none));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen());
    expect(screen.getByText("No matching photos.")).toBeOnTheScreen();
  });

  test("a participant has no footer Invite or People; People lives on the band", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({
      event: openEvent({ usage: { members: 2, storageBytes: "0" } }),
      participants: [organizer, participant],
      photos: oneFrame,
    });
    expect(await screen.findByRole("button", { name: "Add photos" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Invite" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "People in this event" })).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "2 people in the event" })).toBeOnTheScreen();
  });

  test("a viewer has no shutter, but can save; People lives on the band", async () => {
    mockUser = { id: "user-3" };
    await renderScreen({
      event: openEvent({ usage: { members: 2, storageBytes: "0" } }),
      participants: [organizer, viewer],
      photos: oneFrame,
    });

    expect(await screen.findByRole("button", { name: "Save all photos to your phone" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Add photos" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "People in this event" })).not.toBeOnTheScreen();
    expect(screen.queryByText("Viewer")).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "2 people in the event" })).toBeOnTheScreen();
    expect(screen.getByText(/0.*\/ 3 GB/)).toBeOnTheScreen();
    expect(screen.getByLabelText("1 photo")).toBeOnTheScreen();
  });

  test("a viewer's empty event says so, and who can let them add photos", async () => {
    mockUser = { id: "user-3" };
    await renderScreen({ participants: [organizer, viewer], photos: [] });

    expect(await screen.findByText("No photos yet.")).toBeOnTheScreen();
    expect(screen.getByText("You’re a viewer. An organizer can let you add photos.")).toBeOnTheScreen();
  });

  test("a participant's empty event leaves the words to the Add photos button", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ participants: [organizer, participant], photos: [] });

    expect(await screen.findByRole("button", { name: "Add photos" })).toBeOnTheScreen();
    expect(screen.queryByText("No photos yet.")).not.toBeOnTheScreen();
  });

  test("on the last day, the time left counts hours and minutes", async () => {
    await renderScreen({
      event: openEvent({ galleryClosesAt: fromNow(5 * 60 * 60 * 1000 + 42 * 60 * 1000 + 30_000) }),
      photos: oneFrame,
    });
    expect(await screen.findByText(/5h 42m.*left/)).toBeOnTheScreen();
  });

  test("ticks other people's frames added since the last visit", async () => {
    mockVisits.set("event-visit.user-1.event-1", fromNow(-DAY / 2));
    await renderScreen({
      participants: [organizer, participant],
      photos: [
        buildPhoto({ id: "photo-2", addedById: "user-2", createdAt: fromNow(-60_000) }),
        buildPhoto({ id: "photo-1", addedById: "user-2", createdAt: fromNow(-DAY) }),
      ],
    });
    expect(await screen.findByLabelText("Photo 2, by Grace, new")).toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 1, by Grace")).toBeOnTheScreen();
  });

  test("loads later pages only as the contact sheet reaches its end", async () => {
    await renderScreen({ photos: [] });
    await screen.findByText("Weekend meetup");
    mockListPhotos
      .mockResolvedValueOnce({ data: { data: { items: [buildPhoto({ id: "photo-3" })], nextCursor: "next" } } })
      .mockResolvedValueOnce({
        data: { data: { items: [buildPhoto({ id: "photo-2" }), buildPhoto({ id: "photo-1" })], nextCursor: null } },
      });
    await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");

    expect(await screen.findByLabelText("Photo 1, by You")).toBeOnTheScreen();
    await fireEvent(screen.getByTestId("event-gallery"), "endReached");
    expect(await screen.findByLabelText("Photo 3, by You")).toBeOnTheScreen();
    expect(mockListPhotos).toHaveBeenLastCalledWith(expect.objectContaining({ query: { limit: 100, cursor: "next" } }));
  });
});

describe("arriving from an envelope (06.6, 06.7)", () => {
  test("says you are in after joining", async () => {
    mockUser = { id: "user-2" };
    mockParams = { id: "event-1", arrival: "joined" };
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });
    expect(await screen.findByText("Welcome, you’re in")).toBeOnTheScreen();
  });

  test("asks about notes after joining, with the note on the slip's edge instead of under it", async () => {
    mockReadPushPermission.mockResolvedValue("undetermined");
    mockUser = { id: "user-2" };
    mockParams = { id: "event-1", arrival: "joined" };
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });

    expect(await screen.findByText("Want a reminder before photos are deleted?")).toBeOnTheScreen();
    // Once: on the sheet, not under it too.
    expect(screen.getAllByText("Welcome, you’re in")).toHaveLength(1);
  });

  test("says you were already on it", async () => {
    mockParams = { id: "event-1", arrival: "already" };
    await renderScreen({ photos: oneFrame });
    expect(await screen.findByText(/^You’re already in this event/)).toBeOnTheScreen();
  });

  test("a viewer who opens another invite is told who can let them add photos", async () => {
    mockUser = { id: "user-3" };
    mockParams = { id: "event-1", arrival: "already" };
    await renderScreen({ participants: [organizer, viewer], photos: oneFrame });
    expect(await screen.findByText("You’re in as a viewer. An organizer can let you add photos.")).toBeOnTheScreen();
  });

  test("a viewer of an event on hold isn't told photos can be added", async () => {
    mockUser = { id: "user-3" };
    mockParams = { id: "event-1", arrival: "already" };
    await renderScreen({
      event: openEvent({ status: "UNDER_REVIEW" }),
      participants: [organizer, viewer],
      photos: oneFrame,
    });
    expect(await screen.findByText(/^You’re already in this event/)).toBeOnTheScreen();
  });
});

describe("closed (07.9)", () => {
  pinDate("2026-12-15T12:00:00.000Z");

  describe("at its closing time", () => {
    const goOnline = (online: boolean) => act(async () => onlineManager.setOnline(online));
    /** Lets time pass a minute at a time, since React only renders after each `act`. */
    const pass = async (ms: number) => {
      for (let left = ms; left >= 0; left -= MINUTE) {
        await act(async () => void (await jest.advanceTimersByTimeAsync(Math.min(left, MINUTE))));
        if (left === MINUTE) break;
      }
    };
    const MINUTE = 60 * 1000;
    const noAnswer = createConnectionError(new Error("Network request failed"));
    /** The page with its photo, half a minute before the event closes. */
    const renderClosing = async (overrides: Parameters<typeof buildEvent>[0] = {}) => {
      const event = openEvent({ galleryClosesAt: fromNow(MINUTE / 2), ...overrides });
      const client = await renderScreen({ event, photos: oneFrame });
      expect(await screen.findByLabelText(/^Photo 1/)).toBeOnTheScreen();
      return { client, event };
    };
    const photosAreGone = () => {
      expect(screen.queryByLabelText(/^Photo 1/)).not.toBeOnTheScreen();
      expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen();
      expect(screen.queryByRole("button", { name: "Add photos" })).not.toBeOnTheScreen();
      expect(screen.getByRole("button", { name: /^Who was there/ })).toBeOnTheScreen();
    };

    beforeEach(() => jest.useFakeTimers({ advanceTimers: true }));
    afterEach(async () => {
      await goOnline(true);
      jest.useRealTimers();
    });

    test("crosses it out while it's on screen", async () => {
      const { event } = await renderClosing();
      mockFindOne.mockResolvedValue({ data: { data: { ...event, galleryState: "CLOSED" } } });
      await pass(MINUTE);
      photosAreGone();
    });

    test("takes its photos away with no network, the open one too", async () => {
      await renderClosing();
      await fireEvent.press(screen.getByLabelText(/^Photo 1/));
      expect(screen.getByTestId("photo-viewer-dialog")).toBeOnTheScreen();
      await goOnline(false);
      await pass(MINUTE);
      photosAreGone();
    });

    test("does the same while its requests fail, and brings them back if the date was moved", async () => {
      const { event } = await renderClosing();
      mockFindOne.mockRejectedValue(noAnswer);
      await pass(MINUTE);
      photosAreGone();
      await pass(3 * MINUTE);
      photosAreGone();
      // Nobody asked for these questions, so the page doesn't speak of them.
      expect(mockFindOne.mock.calls.length).toBeGreaterThan(3);
      expect(screen.queryByText(/Couldn’t refresh|reach Everglow/)).not.toBeOnTheScreen();
      expect(Alert.alert).not.toHaveBeenCalled();

      mockFindOne.mockResolvedValue({ data: { data: { ...event, galleryClosesAt: fromNow(3 * DAY) } } });
      await pass(MINUTE);
      expect(await screen.findByLabelText(/^Photo 1/)).toBeOnTheScreen();
    });

    test("they stay away when the page is left and opened again before the API answers", async () => {
      const { client } = await renderClosing();
      await goOnline(false);
      await pass(MINUTE);
      await screen.unmount();

      mockFindOne.mockReturnValue(new Promise(() => {}));
      await goOnline(true);
      await render(
        <QueryClientProvider client={client}>
          <EventDetailScreen />
        </QueryClientProvider>,
      );
      photosAreGone();
    });

    test("keeps the photos of an event that ended early until its last day is over", async () => {
      await renderClosing({ deactivatedAt: fromNow(-DAY / 2), galleryClosesAt: fromNow(DAY / 2) });
      await goOnline(false);
      await pass(MINUTE);
      expect(screen.getByLabelText(/^Photo 1/)).toBeOnTheScreen();
    });

    test("closes an event under review too, and doesn't say its photos were removed", async () => {
      await renderClosing({ status: "UNDER_REVIEW" });
      await goOnline(false);
      await pass(MINUTE);
      photosAreGone();
      expect(screen.queryByText(/Photos are deleted|photos were deleted/i)).not.toBeOnTheScreen();
    });
  });

  test("opens People from Who was there after the photos are gone", async () => {
    await renderScreen({
      event: buildEvent({
        galleryState: "CLOSED",
        galleryOpensAt: "2026-09-12T10:00:00.000Z",
        galleryClosesAt: "2026-09-21T10:00:00.000Z",
        usage: { members: 2, storageBytes: "0" },
      }),
      participants: [organizer, participant],
    });

    expect(await screen.findByText("Closed Mon, 21 Sep")).toBeOnTheScreen();
    expect(screen.getByText("Photos are deleted when an event closes.")).toBeOnTheScreen();
    expect(screen.queryByLabelText(`${organizer.name}, Organizer`)).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Add photos" })).not.toBeOnTheScreen();
    expect(mockListPhotos).not.toHaveBeenCalled();

    const people = screen.getByRole("button", { name: "Who was there, 2" });
    expect(within(people).getAllByTestId(/^event-face/, { includeHiddenElements: true })).toHaveLength(2);
    await userEvent.setup().press(people);
    expect(mockPush).toHaveBeenCalledWith("/events/event-1/people");
  });

  const closedEvent = () =>
    buildEvent({
      galleryState: "CLOSED",
      galleryOpensAt: "2026-09-12T10:00:00.000Z",
      galleryClosesAt: "2026-09-21T10:00:00.000Z",
    });

  const cutEvent = () =>
    buildEvent({
      galleryState: "CLOSED",
      galleryOpensAt: new Date(Date.UTC(2026, 9, 18, 16, 0)).toISOString(),
      galleryClosesAt: new Date(Date.UTC(2026, 10, 3, 12, 0)).toISOString(),
      deactivatedAt: new Date(Date.UTC(2026, 10, 3, 12, 0)).toISOString(),
      usage: { members: 24, storageBytes: "0" },
    });

  test("straight after a cut it closed just now, with nothing else to say so", async () => {
    const justNow = new Date(Date.now() - 5000).toISOString();
    await renderScreen({
      event: { ...cutEvent(), galleryClosesAt: justNow, deactivatedAt: justNow },
      participants: [organizer, participant],
    });

    expect(await screen.findByText("Closed just now")).toBeOnTheScreen();
    expect(screen.getByText(/^Sun, 18 Oct.* – .+ · ended early$/)).toBeOnTheScreen();
    expect(screen.getByText("Photos are deleted when an event closes.")).toBeOnTheScreen();
    expect(screen.queryByText(/^Event ended early/)).toBeNull();
  });

  describe("ended early, with its photos here for a last day", () => {
    const endedEvent = () =>
      openEvent({
        deactivatedAt: fromNow(-60 * 1000),
        galleryClosesAt: fromNow(DAY + 60 * 1000),
        invites: [],
        usage: { members: 3, storageBytes: "2048" },
      });
    const emptyEndedEvent = () => ({ ...endedEvent(), usage: { members: 3, storageBytes: "0" } });

    test.each([
      ["the host", "user-1"],
      ["a guest", "user-2"],
    ])("%s is told why, and can only save", async (_, userId) => {
      mockUser = { id: userId };
      await renderScreen({ event: endedEvent(), photos: [buildPhoto()], participants: [organizer, participant] });

      expect(await screen.findByText("Ended early")).toBeOnTheScreen();
      expect(screen.getByText("Nobody can add photos or join anymore. Save the ones you want.")).toBeOnTheScreen();
      expect(screen.getByRole("button", { name: "Save all photos to your phone" })).toBeEnabled();
      expect(screen.queryByTestId("event-add-photos")).toBeNull();
      expect(screen.queryByRole("button", { name: "Invite" })).toBeNull();
    });

    test("the host can't end it again, nor delete it before its photos are gone", async () => {
      await renderScreen({ event: endedEvent(), photos: [buildPhoto()], participants: [organizer, coOrganizer] });
      await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));

      expect(await screen.findByRole("button", { name: "Event settings" })).toBeOnTheScreen();
      expect(screen.queryByTestId("event-menu-end-early")).toBeNull();
      expect(screen.queryByTestId("event-menu-delete")).toBeNull();
    });

    test("without photos there is nothing to save, and the host can delete it", async () => {
      await renderScreen({ event: emptyEndedEvent(), participants: [organizer, participant] });
      const user = userEvent.setup();

      expect(await screen.findByText("Nobody can add photos or join anymore.")).toBeOnTheScreen();
      expect(screen.queryByText(/Save the ones you want/)).toBeNull();
      await user.press(screen.getByRole("button", { name: "Event menu" }));
      await user.press(await screen.findByTestId("event-menu-delete"));

      expect(await screen.findByText("Ended early · 3 people")).toBeOnTheScreen();
      expect(screen.getByText("The event disappears for all 3 people. This can’t be undone.")).toBeOnTheScreen();
      await user.press(screen.getByTestId("delete-event-confirm"));
      await waitFor(() =>
        expect(mockRemoveEvent).toHaveBeenCalledWith(expect.objectContaining({ path: { eventId: "event-1" } })),
      );
    });

    test("an API that refuses to delete it yet says when it can", async () => {
      mockRemoveEvent.mockRejectedValue(createApiError("Forbidden", { status: 403, code: "EVENT_STILL_ACTIVE" }));
      await renderScreen({ event: emptyEndedEvent(), participants: [organizer, participant] });
      const user = userEvent.setup();
      await user.press(await screen.findByRole("button", { name: "Event menu" }));
      await user.press(await screen.findByTestId("event-menu-delete"));
      await user.press(await screen.findByTestId("delete-event-confirm"));

      expect(await screen.findByText("You can delete the event once it has closed.")).toBeOnTheScreen();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    test("a guest can't delete it, nor the host while something still takes up space", async () => {
      mockUser = { id: "user-2" };
      await renderScreen({ event: emptyEndedEvent(), participants: [organizer, participant] });
      await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));
      expect(await screen.findByRole("button", { name: "Leave the event" })).toBeOnTheScreen();
      expect(screen.queryByTestId("event-menu-delete")).toBeNull();
      await screen.unmount();

      mockUser = { id: "user-1" };
      await renderScreen({ event: endedEvent(), participants: [organizer, participant] });
      await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));
      expect(await screen.findByRole("button", { name: "Event settings" })).toBeOnTheScreen();
      expect(screen.queryByTestId("event-menu-delete")).toBeNull();
    });
  });

  test("a roll cut earlier says it was cut early, under the day it closed", async () => {
    await renderScreen({ event: cutEvent(), participants: [organizer, participant] });
    expect(await screen.findByRole("header", { name: cutEvent().title })).toHaveProp(
      "maxFontSizeMultiplier",
      MaxTextScale.bigName,
    );

    expect(await screen.findByText("Closed Tue, 3 Nov")).toBeOnTheScreen();
    expect(screen.getByText("Sun, 18 Oct – Tue, 3 Nov · ended early")).toBeOnTheScreen();
    expect(screen.getByText("Photos are deleted when an event closes.")).toBeOnTheScreen();
    expect(screen.queryByText(/^Event ended early/)).toBeNull();
  });

  test("an event ended before it opened says so, with no dates running backwards", async () => {
    const endedAt = new Date(Date.UTC(2026, 8, 24, 12, 0)).toISOString();
    await renderScreen({
      event: { ...cutEvent(), galleryClosesAt: endedAt, deactivatedAt: endedAt },
      participants: [organizer, participant],
    });

    expect(await screen.findByText("Closed Thu, 24 Sep")).toBeOnTheScreen();
    expect(screen.getByText("Set for Sun, 18 Oct · never opened")).toBeOnTheScreen();
    expect(screen.queryByText("Photos are deleted when an event closes.")).toBeNull();
    expect(screen.queryByText(/ended early/)).toBeNull();
    expect(screen.getByRole("button", { name: "People, 24" })).toBeOnTheScreen();

    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Delete the event" }));
    expect(await screen.findByText("The event disappears for all 24 people. This can’t be undone.")).toBeOnTheScreen();
  });

  test("a closed event says its photos are gone, but not while Everglow keeps them for a review", async () => {
    const gone = "Photos are deleted when an event closes.";
    await renderScreen({ event: closedEvent(), participants: [organizer] });
    expect(await screen.findByText(gone)).toBeOnTheScreen();
    await screen.unmount();

    await renderScreen({ event: { ...closedEvent(), status: "UNDER_REVIEW" }, participants: [organizer] });
    expect(await screen.findByText("Closed Mon, 21 Sep")).toBeOnTheScreen();
    expect(screen.queryByText(gone)).toBeNull();
  });

  test("a closed event still shows its description", async () => {
    await renderScreen({ event: { ...closedEvent(), description: "Cake at eight." }, participants: [organizer] });
    expect(await screen.findByText("Cake at eight.")).toBeOnTheScreen();
  });

  test("a closed roll's sole organizer alone gets Delete and no Leave", async () => {
    await renderScreen({ event: closedEvent(), participants: [organizer] });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));

    expect(screen.getByRole("button", { name: "Delete the event" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "End now" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Leave the event" })).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Event settings" })).toBeOnTheScreen();
  });

  test("a closed event's last organizer with others is asked to hand it over before leaving", async () => {
    await renderScreen({ event: closedEvent(), participants: [organizer, participant] });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Leave the event" }));

    expect(await screen.findByText("Every event needs an organizer")).toBeOnTheScreen();
  });

  test("with another organizer, Leave is on the page and Delete in the menu", async () => {
    await renderScreen({ event: closedEvent(), participants: [organizer, coOrganizer, participant] });
    expect(await screen.findByTestId("closed-event-leave")).toBeOnTheScreen();
    await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));

    const menu = within(screen.getByTestId("event-menu"));
    expect(menu.getByRole("button", { name: "Delete the event" })).toBeOnTheScreen();
    expect(menu.queryByRole("button", { name: "Leave the event" })).not.toBeOnTheScreen();
  });

  test("a participant's menu has no Delete, and no Leave, which is on the page", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ event: closedEvent(), participants: [organizer, participant] });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));

    const menu = within(screen.getByTestId("event-menu"));
    expect(menu.queryByRole("button", { name: "Delete the event" })).not.toBeOnTheScreen();
    expect(menu.queryByRole("button", { name: "Leave the event" })).not.toBeOnTheScreen();
    expect(screen.getByTestId("closed-event-leave", { includeHiddenElements: true })).toBeOnTheScreen();
  });

  const reportAt = (queue: string, id = "report-1") => ({
    id,
    eventId: "event-1",
    targetType: "MEMBER",
    photoId: null,
    reportedUserId: id,
    reason: "HARASSMENT",
    note: null,
    status: "OPEN",
    queue,
    createdAt: "2026-09-20T12:00:00.000Z",
    updatedAt: "2026-09-20T12:00:00.000Z",
  });

  test.each([
    ["reports are with Everglow", [reportAt("PLATFORM")], "Reports with Everglow"],
    ["one is still to check", [reportAt("PLATFORM"), reportAt("ORGANIZERS", "report-2")], "1 report to check"],
  ])("while %s, Delete in the menu says so and opens them", async (_, reports, reason) => {
    mockReports = reports;
    await renderScreen({ event: closedEvent(), participants: [organizer, participant] });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: /^Event menu/ }));
    await user.press(await screen.findByRole("button", { name: `Delete the event, ${reason}` }));

    expect(mockPush).toHaveBeenCalledWith({ pathname: "/events/[id]/reports", params: { id: "event-1" } });
    expect(screen.queryByText("Delete the event?")).toBeNull();
  });

  test("a closed event's menu button has the dot too, and its Delete says the report in the accent", async () => {
    mockReports = [reportAt("ORGANIZERS")];
    await renderScreen({ event: closedEvent(), participants: [organizer, participant] });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu, 1 report to check" }));

    const menu = within(screen.getByTestId("event-menu"));
    expect(menu.getByText("1 to check")).toHaveProp("className", expect.stringContaining("text-attention"));
    expect(menu.getByText("1 report to check")).toHaveProp("className", expect.stringContaining("text-attention"));
    expect(menu.getByText("Delete the event")).toHaveProp("className", expect.not.stringContaining("text-pencil"));
  });

  test("reports with Everglow give no dot, and stay gray in the menu", async () => {
    mockReports = [reportAt("PLATFORM")];
    await renderScreen({ event: closedEvent(), participants: [organizer, participant] });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));

    const reason = await screen.findByText("Reports with Everglow");
    expect(reason).toHaveProp("className", expect.not.stringContaining("text-attention"));
    expect(screen.queryByTestId("icon-button-dot", { includeHiddenElements: true })).toBeNull();
  });

  test("under review, Delete in the menu is off and says why", async () => {
    await renderScreen({ event: { ...closedEvent(), status: "UNDER_REVIEW" }, participants: [organizer, participant] });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));

    expect(screen.getByRole("button", { name: "Delete the event, On hold" })).toBeDisabled();
  });

  test("Delete from the menu opens the delete slip, deletes and goes Home once it has gone", async () => {
    await renderScreen({
      event: { ...closedEvent(), title: "Lake weekend", usage: { members: 11, storageBytes: "0" } },
      participants: [organizer, participant],
    });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Delete the event" }));

    expect(await screen.findByText("Closed Mon, 21 Sep · 11 people")).toBeOnTheScreen();
    expect(screen.getByText(/for all 11 people/)).toBeOnTheScreen();
    const nativeDismiss = screen.getByTestId("event-dialog", { includeHiddenElements: true }).props.onDismiss;
    await user.press(screen.getByTestId("delete-event-confirm"));

    await waitFor(() =>
      expect(mockRemoveEvent).toHaveBeenCalledWith(expect.objectContaining({ path: { eventId: "event-1" } })),
    );
    // Home only once the slip has gone, and the deleted roll isn't fetched again.
    expect(mockReplace).not.toHaveBeenCalled();
    const fetches = mockFindOne.mock.calls.length;
    await waitFor(() => expect(screen.queryByTestId("event-dialog", { includeHiddenElements: true })).toBeNull());
    await act(async () => nativeDismiss());
    expect(mockDismissAll).toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith("/events");
    expect(mockFindOne).toHaveBeenCalledTimes(fetches);
  });

  test.each([
    {
      when: "its photos are gone",
      usage: { members: 3, storageBytes: "0" },
      says: "The event disappears for all 3 people. Its photos were already deleted when it closed. This can’t be undone.",
    },
    {
      when: "it closed so recently that its photos are still there",
      usage: { members: 3, storageBytes: "1024" },
      says: "The event disappears for all 3 people, and its photos are deleted. This can’t be undone.",
    },
    {
      when: "only you are in it",
      usage: { members: 1, storageBytes: "0" },
      says: "The event disappears. Its photos were already deleted when it closed. This can’t be undone.",
    },
  ])("the delete slip says what goes when $when", async ({ usage, says }) => {
    await renderScreen({ event: { ...closedEvent(), usage }, participants: [organizer] });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Delete the event" }));

    expect(await screen.findByText(says)).toBeOnTheScreen();
    expect(within(screen.getByTestId("delete-event-confirm")).getByText("Delete the event")).toBeOnTheScreen();
  });

  test("coming back to the app while the event is being deleted still ends on Home", async () => {
    const deleted = deferred<unknown>();
    mockRemoveEvent.mockReturnValue(deleted.promise);
    const client = await renderScreen({
      event: { ...closedEvent(), title: "Lake weekend" },
      participants: [organizer, participant],
    });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Delete the event" }));
    const nativeDismiss = screen.getByTestId("event-dialog", { includeHiddenElements: true }).props.onDismiss;
    await user.press(await screen.findByTestId("delete-event-confirm"));

    // The event is asked for again on the way back, and is already gone.
    mockFindOne.mockRejectedValue(createApiError("Event not found", { status: 404, code: "NOT_FOUND" }));
    await act(() => client.refetchQueries({ queryKey: eventsKeys.detail("event-1") }));
    expect(screen.getByRole("header", { name: "Lake weekend", includeHiddenElements: true })).toBeOnTheScreen();

    await act(async () => deleted.resolve({ data: undefined }));
    await waitFor(() => expect(screen.queryByTestId("event-dialog", { includeHiddenElements: true })).toBeNull());
    await act(async () => nativeDismiss());
    expect(mockReplace).toHaveBeenCalledWith("/events");
  });

  test("a refused delete says why in the slip and stays", async () => {
    mockRemoveEvent.mockRejectedValue(createApiError("Forbidden", { status: 403, code: "EVENT_HAS_OPEN_REPORTS" }));
    await renderScreen({ event: { ...closedEvent(), title: "Lake weekend" }, participants: [organizer, participant] });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Delete the event" }));
    await user.press(await screen.findByTestId("delete-event-confirm"));

    expect(await screen.findByText(/reports waiting for a decision/)).toBeOnTheScreen();
    expect(screen.getByTestId("delete-event-confirm")).toBeEnabled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockDismissAll).not.toHaveBeenCalled();
  });

  test("a participant who can't leave is told why", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ event: closedEvent(), participants: [organizer, participant] });
    mockLeave.mockRejectedValueOnce(createApiError("Couldn’t leave this roll.", { status: 400 }));
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Leave the event" }));
    // A closed roll can't be joined again, so the slip doesn't offer the invite.
    expect(await screen.findByText("It has closed, so you can’t join it again.")).toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: "Leave the event" }));

    expect(await screen.findByText("Couldn’t leave this roll.")).toBeOnTheScreen();
    expect(screen.getByText("Closed Mon, 21 Sep", { includeHiddenElements: true })).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test("an organizer opens People from the menu on a closed roll, which has no band", async () => {
    await renderScreen({ event: closedEvent(), participants: [organizer, participant] });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "People" }));

    expect(mockPush).toHaveBeenCalledWith("/events/event-1/people");
  });

  test("places the arrival note and notice above the Leave button and bottom safe area without overlapping", async () => {
    mockSafeAreaInsets.mockReturnValue({ top: 0, bottom: 48, left: 0, right: 0 });
    mockParams = { id: "event-1", arrival: "already" };
    await renderScreen({ event: closedEvent(), participants: [organizer, participant] });

    const arrival = await screen.findByText(/^You’re already in this event/);
    expect(arrival.parent?.parent).toHaveStyle({ bottom: 48 + 88 });

    mockFindOne.mockRejectedValueOnce(createApiError("Server error", { status: 500 }));
    await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");

    const noticeText = await screen.findByText("Couldn’t refresh. Pull to try again.");
    expect(noticeText.parent?.parent).toHaveStyle({ bottom: 48 + 88 + 64 });
  });

  test("places a lone notice on a closed event above the Leave button and bottom safe area", async () => {
    mockSafeAreaInsets.mockReturnValue({ top: 0, bottom: 48, left: 0, right: 0 });
    await renderScreen({ event: closedEvent(), participants: [organizer, participant] });
    await screen.findByText("Closed Mon, 21 Sep");

    mockFindOne.mockRejectedValueOnce(createApiError("Server error", { status: 500 }));
    await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");

    const noticeText = await screen.findByText("Couldn’t refresh. Pull to try again.");
    expect(noticeText.parent?.parent).toHaveStyle({ bottom: 48 + 88 });
  });
});

describe("held by Everglow (07.10, 07.11)", () => {
  test("under review: frames stay, the shutter says On hold, and pressing it says why", async () => {
    await renderScreen({ event: openEvent({ status: "UNDER_REVIEW" }), photos: oneFrame });

    // The band, the note and the shutter all say it.
    expect(await screen.findAllByText("On hold")).toHaveLength(3);
    // The review doesn't stop the clock, so people have to save in time.
    expect(screen.getByText(/It still closes on its date, and nobody can see the photos after that/)).toBeOnTheScreen();
    expect(await screen.findByLabelText("Photo 1, by You")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Add photos" })).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Save all photos to your phone" })).toBeEnabled();

    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Event on hold" }));
    expect(await screen.findByRole("header", { name: "This event is on hold" })).toBeOnTheScreen();
    expect(screen.getByLabelText("This event is on hold")).toBeOnTheScreen();
    expect(mockLaunchLibrary).not.toHaveBeenCalled();
    await user.press(screen.getByRole("button", { name: "Ok" }));
    await waitFor(() => expect(screen.queryByTestId("event-dialog", { includeHiddenElements: true })).toBeNull());
  });

  test("suspended: nothing is shown or fetched, and an organizer can cut the roll", async () => {
    await renderScreen({ event: openEvent({ status: "SUSPENDED" }) });

    expect(await screen.findByText("Suspended by Everglow")).toBeOnTheScreen();
    expect(screen.getByText("Hidden")).toBeOnTheScreen();
    expect(mockListPhotos).not.toHaveBeenCalled();

    // No sheet is open, so the cut screen opens straight away.
    await userEvent.setup().press(screen.getByRole("button", { name: "End event now" }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/events/[id]/end-early", params: { id: "event-1" } });
    expect(mockDeactivate).not.toHaveBeenCalled();
  });

  test("suspended: just cut, the roll says so, since it shows no closed state", async () => {
    const now = new Date().toISOString();
    await renderScreen({
      event: openEvent({ status: "SUSPENDED", galleryState: "CLOSED", galleryClosesAt: now, deactivatedAt: now }),
    });

    expect(await screen.findByText("Suspended by Everglow")).toBeOnTheScreen();
    expect(screen.getByText("Event ended early")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "End event now" })).not.toBeOnTheScreen();
  });

  test("suspended: a participant can only read why", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ event: openEvent({ status: "SUSPENDED" }), participants: [organizer, participant] });
    expect(await screen.findByText("Suspended by Everglow")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "End event now" })).not.toBeOnTheScreen();
    await userEvent.setup().press(screen.getByRole("button", { name: "What this means" }));
    expect(mockOpenBrowser).toHaveBeenCalledWith("https://everglow.social/en/terms");
  });
});

describe("adding photos (08)", () => {
  test("uploads a selected photo and refreshes the roll", async () => {
    await renderScreen({ photos: oneFrame });
    await screen.findByLabelText("Photo 1, by You");
    const photoCallsBefore = mockListPhotos.mock.calls.length;
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));

    await waitFor(() =>
      expect(mockCreateUploadUrls).toHaveBeenCalledWith({
        path: { eventId: "event-1" },
        // The file's size on disk, not the picker's fileSize.
        body: { files: [{ contentType: "image/jpeg", sizeBytes: IMAGE_BYTES.length, requestKey: REQUEST_KEY }] },
        signal: expect.any(Object),
        throwOnError: true,
      }),
    );
    expect(mockUploadAsync).toHaveBeenCalledWith("file://photo.jpg", "https://upload.example.com/slot");
    await waitFor(() =>
      expect(mockConfirmUploads).toHaveBeenCalledWith({
        path: { eventId: "event-1" },
        body: { photoIds: ["photo-2"] },
        signal: expect.any(Object),
        throwOnError: true,
      }),
    );
    await waitFor(() => expect(mockListPhotos.mock.calls.length).toBeGreaterThan(photoCallsBefore));
    await waitFor(() => expect(screen.queryByText(/Uploading/)).not.toBeOnTheScreen());
  });

  test("picks photos without a crop step (08.1)", async () => {
    await renderScreen();
    await screen.findByText("Weekend meetup");
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));

    await waitFor(() => expect(mockLaunchLibrary).toHaveBeenCalled());
    const options = mockLaunchLibrary.mock.calls[0][0];
    expect(options).not.toHaveProperty("allowsEditing");
    expect(options).not.toHaveProperty("aspect");
    expect(options).toMatchObject({ allowsMultipleSelection: true, mediaTypes: ["images"] });
  });

  test("says it is getting the photos until the picker hands the photos over, and clears it on cancel", async () => {
    const picked = deferred<unknown>();
    mockLaunchLibrary.mockReturnValue(picked.promise);
    await renderScreen();
    await screen.findByText("Weekend meetup");
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));

    expect(await screen.findByText("Getting photos…")).toBeOnTheScreen();
    expect(screen.queryByText(/Uploading/)).not.toBeOnTheScreen();
    picked.resolve({ canceled: true, assets: null });

    expect(await screen.findByRole("button", { name: "Add photos" })).toBeEnabled();
    expect(mockCreateUploadUrls).not.toHaveBeenCalled();
  });

  test("says why photos the phone couldn't hand over weren't added", async () => {
    mockLaunchLibrary.mockRejectedValue(new Error("Failed to read picked image"));
    await renderScreen();
    await screen.findByText("Weekend meetup");
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));

    expect(
      await screen.findByText(
        "Couldn’t open what you picked. If it’s only in iCloud, check your connection and try again.",
      ),
    ).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Add photos" })).toBeEnabled();
    expect(mockCreateUploadUrls).not.toHaveBeenCalled();
  });

  test("puts new frames at the top of the sheet while they develop, and opens the tray (08.2)", async () => {
    pickPhotos(2);
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    const sent = deferred<unknown>();
    mockUploadAsync.mockReturnValue(sent.promise);
    await renderScreen({ photos: oneFrame });
    await screen.findByLabelText("Photo 1, by You");
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Add photos" }));

    expect(await screen.findByLabelText("Photo 3, uploading")).toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 2, uploading")).toBeOnTheScreen();
    expect(screen.getByText("Uploading 1 of 2")).toBeOnTheScreen();

    await user.press(screen.getByText("Uploading 1 of 2"));
    expect(mockPush).toHaveBeenCalledWith("/events/event-1/uploads");
    await user.press(screen.getByText("Uploads ›"));
    expect(mockPush).toHaveBeenCalledTimes(2);
    sent.resolve({ status: 200, body: "", headers: {} });
    await waitFor(() => expect(mockConfirmUploads).toHaveBeenCalled());
  });

  test("the screen stays on while the phone fetches the picked photos", async () => {
    const picked = deferred<unknown>();
    mockLaunchLibrary.mockReturnValueOnce(picked.promise);
    await renderScreen({ photos: oneFrame });
    await screen.findByLabelText("Photo 1, by You");
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));
    await waitFor(() => expect(mockAwake.size).toBe(1));
    await act(async () => picked.resolve({ canceled: true, assets: null }));
    await waitFor(() => expect(mockAwake.size).toBe(0));
  });

  test("uploads many photos in batches of 20 and counts them as they develop", async () => {
    pickPhotos(25);
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    const lastConfirm = deferred<unknown>();
    mockConfirmUploads.mockImplementation(async (request) => {
      if (request.body.photoIds.includes("photo-new-21")) await lastConfirm.promise;
      return confirmAllReady(request);
    });
    await renderScreen();
    await screen.findByText("Weekend meetup");
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));

    expect(await screen.findByText("Uploading 21 of 25")).toBeOnTheScreen();
    lastConfirm.resolve(undefined);

    await waitFor(() => expect(screen.queryByText(/Uploading/)).not.toBeOnTheScreen());
    expect(mockCreateUploadUrls.mock.calls.map(([request]) => request.body.files.length)).toEqual([20, 5]);
  });

  test("a photo counts once it has landed, also after the page is read again", async () => {
    pickPhotos(3);
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    const rest = deferred<unknown>();
    mockUploadAsync.mockResolvedValueOnce({ status: 200, body: "", headers: {} }).mockReturnValue(rest.promise);
    const client = await renderScreen({ photos: oneFrame });
    await screen.findByLabelText("1 photo");
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));

    expect(await screen.findByText("Uploading 2 of 3")).toBeOnTheScreen();
    expect(screen.getByLabelText("2 photos")).toBeOnTheScreen();

    // Such as on coming back to the app: the photo comes with the event's own list now.
    mockDetailResponses({
      event: openEvent({ photoCount: 2 }),
      photos: [buildPhoto({ id: "photo-new-1", createdAt: fromNow(0) }), ...oneFrame],
    });
    await act(async () => client.invalidateQueries());
    expect(await screen.findByLabelText("Photo 2, by You")).toBeOnTheScreen();
    expect(screen.getByLabelText("2 photos")).toBeOnTheScreen();
    expect(screen.getByText("Uploading 2 of 3")).toBeOnTheScreen();
    rest.resolve({ status: 200, body: "", headers: {} });
    await waitFor(() => expect(screen.queryByText(/^Uploading/)).not.toBeOnTheScreen());
  });

  test("photos added offline wait in the tray and develop once the connection is back", async () => {
    const client = await renderScreen({ photos: oneFrame });
    await screen.findByLabelText("Photo 1, by You");
    await act(async () => mockConnectionListener?.({ isConnected: false }));
    const user = userEvent.setup();

    await user.press(screen.getByRole("button", { name: "Add photos" }));

    expect(await screen.findByText("1 waiting · offline")).toBeOnTheScreen();
    expect(mockCreateUploadUrls).not.toHaveBeenCalled();
    expect(mockUploadAsync).not.toHaveBeenCalled();
    await screen.rerender(
      <QueryClientProvider client={client}>
        <UploadsScreen />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Waiting · offline")).toBeOnTheScreen();

    await act(async () => mockConnectionListener?.({ isConnected: true }));

    await waitFor(() => expect(mockConfirmUploads).toHaveBeenCalledTimes(1));
    expect(mockCreateUploadUrls).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Uploaded")).toBeOnTheScreen();
  });

  test("says so for a few seconds once all the photos are in the event, to screen readers too", async () => {
    const said = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => {});
    jest.useFakeTimers({ advanceTimers: true });
    try {
      pickPhotos(2);
      mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
      await renderScreen({ photos: oneFrame });
      await screen.findByLabelText("Photo 1, by You");
      await fireEvent.press(screen.getByRole("button", { name: "Add photos" }));

      expect(await screen.findByText("Your 2 photos are in the event.")).toBeOnTheScreen();
      expect(said).toHaveBeenCalledWith("Your 2 photos are in the event.", { queue: true });
      await act(async () => jest.advanceTimersByTime(NOTICE_MS));
      expect(screen.queryByText("Your 2 photos are in the event.")).not.toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
      said.mockRestore();
    }
  });

  test.each([
    ["one of them didn't upload", () => mockUploadAsync.mockResolvedValueOnce({ status: 500, body: "", headers: {} })],
    ["another screen is in front", () => (mockInFront = false)],
  ])("doesn't say that the photos are in the event when %s", async (_name, arrange) => {
    pickPhotos(2);
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    await renderScreen({ photos: oneFrame });
    await screen.findByLabelText("Photo 1, by You");
    arrange();
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));

    await waitFor(() => expect(mockConfirmUploads).toHaveBeenCalled());
    await waitFor(() => expect(getQueue("event-1").running).toBe(false));
    expect(screen.queryByText(/in the event\.$/)).not.toBeOnTheScreen();
  });

  test.each<[string, string, Partial<ReturnType<typeof openEvent>>, boolean]>([
    ["this event", "event-1", {}, true],
    ["another event", "event-2", {}, false],
    ["this event once it takes no more photos", "event-1", { deactivatedAt: fromNow(-DAY) }, false],
  ])("only speaks of photos for the event on the page: %s", async (_name, eventId, details, says) => {
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    await renderScreen({ event: { ...openEvent(), ...details }, photos: oneFrame });
    await screen.findByLabelText("Photo 1, by You");
    const picked = {
      key: "a",
      name: "IMG_1",
      uri: "file://a.jpg",
      contentType: "image/jpeg" as const,
      sizeBytes: IMAGE_BYTES.length,
    };
    await act(async () => addToQueue(eventId, [{ ...picked, status: { kind: "waiting" } }], async () => undefined));

    await waitFor(() => expect(mockConfirmUploads).toHaveBeenCalled());
    await waitFor(() => expect(getQueue(eventId).running).toBe(false));
    expect(screen.queryAllByText("Your photo is in the event.")).toHaveLength(says ? 1 : 0);
  });

  test("offline, picks past what the phone may hold are refused with a note, and nothing is copied", async () => {
    const queued = Array.from({ length: OFFLINE_QUEUE_LIMIT.files }, (_, index) => ({
      key: `queued-${index}`,
      name: `IMG_${index}`,
      uri: `file://queued-${index}.jpg`,
      contentType: "image/jpeg" as const,
      sizeBytes: 1,
      status: { kind: "waiting" as const },
    }));
    await renderScreen({ photos: oneFrame });
    await screen.findByLabelText("Photo 1, by You");
    await act(async () => mockConnectionListener?.({ isConnected: false }));
    await act(async () => addToQueue("event-2", queued, async () => undefined));

    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));

    expect(await screen.findByText("The upload queue is full. Let what’s waiting go first.")).toBeOnTheScreen();
    expect(getQueue("event-1").items).toEqual([]);
  });

  test("keeps a frame that didn't take crossed out where it was, and Retry sends it again (08.4)", async () => {
    mockUploadAsync.mockRejectedValueOnce(new TypeError("Network request failed"));
    const client = await renderScreen({ photos: oneFrame });
    await screen.findByLabelText("Photo 1, by You");
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Add photos" }));

    expect(await screen.findByText("1 didn’t upload")).toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 2, didn’t upload")).toBeOnTheScreen();
    expect(screen.getByTestId("uploads-need-attention", { includeHiddenElements: true })).toBeOnTheScreen();
    await user.press(screen.getByText("1 didn’t upload"));
    expect(mockPush).toHaveBeenCalledWith("/events/event-1/uploads");
    await screen.rerender(
      <QueryClientProvider client={client}>
        <UploadsScreen />
      </QueryClientProvider>,
    );

    mockConfirmUploads.mockResolvedValueOnce({ data: { data: [{ photoId: "photo-2", status: "MISSING" }] } });
    await user.press(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(mockConfirmUploads).toHaveBeenCalledTimes(2));
    expect(mockCreateUploadUrls).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByText(/didn’t upload/)).not.toBeOnTheScreen());
  });

  test("a photo already on the roll keeps its frame where it is, with nothing to retry", async () => {
    pickPhotos(2);
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    const confirmed = deferred<unknown>();
    mockConfirmUploads.mockImplementationOnce(async () => {
      await confirmed.promise;
      return {
        data: {
          data: [
            { photoId: "photo-new-1", status: "READY" },
            { photoId: "photo-new-2", status: "DUPLICATE", existingPhotoId: "photo-1" },
          ],
        },
      };
    });
    await renderScreen({ photos: oneFrame });
    await screen.findByLabelText("Photo 1, by You");
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));
    expect(await screen.findByLabelText("Photo 3, uploading")).toBeOnTheScreen();
    mockListPhotos.mockResolvedValue({
      data: { data: { items: [buildPhoto({ id: "photo-new-1" }), ...oneFrame], nextCursor: null } },
    });

    confirmed.resolve(undefined);

    // One new frame, and the copy never takes a number of its own.
    await waitFor(() => expect(screen.queryByText(/Uploading/)).not.toBeOnTheScreen());
    expect(screen.queryByLabelText(/uploading|didn’t upload/)).not.toBeOnTheScreen();
    expect(screen.getAllByLabelText(/^Photo \d+, by You$/)).toHaveLength(2);
    expect(screen.queryByLabelText("Photo 3, by You")).not.toBeOnTheScreen();
    expect(screen.queryByText(/didn’t upload|can’t be added/)).not.toBeOnTheScreen();
    expect(screen.queryByTestId("uploads-need-attention", { includeHiddenElements: true })).not.toBeOnTheScreen();
  });

  test("native bytes fill the tray bar, which finishes before confirmation marks it Developed", async () => {
    const uploaded = deferred<unknown>();
    const confirmed = deferred<unknown>();
    mockFileSize.mockReturnValue(100);
    mockUploadAsync.mockReturnValueOnce(uploaded.promise);
    mockConfirmUploads.mockReturnValueOnce(confirmed.promise);
    const client = await renderScreen();
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Add photos" }));
    await user.press(await screen.findByText("Uploading 1 of 1"));
    await screen.rerender(
      <QueryClientProvider client={client}>
        <UploadsScreen />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("progressbar", { name: "Photo 1, Uploading" })).toHaveAccessibilityValue({
      now: 0,
    });
    await act(async () => mockUploadProgress.get("file://photo.jpg")!({ bytesSent: 50 }));
    expect(screen.getByRole("progressbar", { name: "Photo 1, Uploading" })).toHaveAccessibilityValue({ now: 50 });
    await act(async () => mockUploadProgress.get("file://photo.jpg")!({ bytesSent: 100 }));
    expect(screen.getByRole("progressbar", { name: "Photo 1, Finishing" })).toHaveAccessibilityValue({ now: 100 });
    await act(async () => uploaded.resolve({ status: 200, body: "", headers: {} }));
    await waitFor(() => expect(mockConfirmUploads).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText("Photo 1, Uploaded")).not.toBeOnTheScreen();
    await act(async () => confirmed.resolve({ data: { data: [{ photoId: "photo-2", status: "READY" }] } }));
    expect(await screen.findByLabelText("Photo 1, Uploaded")).toBeOnTheScreen();
    expect(screen.queryByRole("progressbar")).not.toBeOnTheScreen();
    expect(screen.queryByText(/MB/)).not.toBeOnTheScreen();
  });

  test("one failed photo can be retried and another removed without uploading both", async () => {
    pickPhotos(2);
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    mockUploadAsync.mockResolvedValue({ status: 403, body: "", headers: {} });
    const client = await renderScreen();
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Add photos" }));
    await screen.findByText("2 didn’t upload");
    await user.press(screen.getByRole("button", { name: "Open uploads, some photos need attention" }));
    await screen.rerender(
      <QueryClientProvider client={client}>
        <UploadsScreen />
      </QueryClientProvider>,
    );
    mockUploadAsync.mockReset().mockResolvedValue({ status: 200, body: "", headers: {} });
    mockConfirmUploads.mockResolvedValueOnce({ data: { data: [{ photoId: "photo-new-1", status: "MISSING" }] } });
    await user.press(await screen.findByRole("button", { name: "Retry Photo 1" }));
    await waitFor(() => expect(screen.getByLabelText(/Photo 1, Uploaded/)).toBeOnTheScreen());
    expect(mockUploadAsync).toHaveBeenCalledTimes(1);
    expect(mockUploadAsync.mock.calls[0][0]).toBe("file://photo-0.jpg");
    expect(screen.getByRole("button", { name: "Retry Photo 2" })).toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: "Remove Photo 2 from uploads" }));
    expect(screen.queryByLabelText(/Photo 2,/)).not.toBeOnTheScreen();
    expect(mockUploadAsync).toHaveBeenCalledTimes(1);
    expect(mockRemovePhoto).not.toHaveBeenCalled();
  });

  test("an unmeasurable selection stays visible without preventing the other photo from uploading", async () => {
    mockLaunchLibrary.mockResolvedValue({
      canceled: false,
      assets: [
        { uri: "file://unavailable.jpg", fileName: "Unavailable.jpg" },
        { uri: "file://valid.jpg", fileName: "Valid.jpg" },
      ],
    });
    mockFileSize.mockImplementation((uri: string) => (uri.includes("unavailable") ? 0 : IMAGE_BYTES.length));
    const client = await renderScreen();
    await userEvent.setup().press(await screen.findByRole("button", { name: "Add photos" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/events/event-1/uploads"));
    expect(mockCreateUploadUrls).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { files: [{ contentType: "image/jpeg", sizeBytes: IMAGE_BYTES.length, requestKey: REQUEST_KEY }] },
      }),
    );
    await screen.rerender(
      <QueryClientProvider client={client}>
        <UploadsScreen />
      </QueryClientProvider>,
    );
    expect(await screen.findByLabelText("Unavailable, Didn’t upload · file unavailable")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Remove Unavailable from uploads" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Retry Unavailable" })).not.toBeOnTheScreen();
    expect(mockUploadAsync).toHaveBeenCalledWith("file://valid.jpg", expect.any(String));
  });

  test("the attention button stays available while another photo uploads and after it completes", async () => {
    pickPhotos(2);
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    const pending = deferred<unknown>();
    mockUploadAsync.mockResolvedValueOnce({ status: 503, body: "", headers: {} }).mockReturnValueOnce(pending.promise);
    await renderScreen();
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Add photos" }));
    expect(await screen.findByRole("button", { name: "Open uploads, some photos need attention" })).toBeOnTheScreen();
    expect(screen.getByText("Uploading 1 of 1")).toBeOnTheScreen();
    expect(screen.getByTestId("uploads-need-attention", { includeHiddenElements: true })).toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: "Open uploads, some photos need attention" }));
    expect(mockPush).toHaveBeenCalledWith("/events/event-1/uploads");
    await act(async () => pending.resolve({ status: 200, body: "", headers: {} }));
    expect(await screen.findByText("1 didn’t upload")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Open uploads, some photos need attention" })).toBeOnTheScreen();
  });

  test("sends what can go and opens the tray when some can't be added (08.5)", async () => {
    mockLaunchLibrary.mockResolvedValue({
      canceled: false,
      assets: [
        { uri: "file://IMG_2231.jpg", fileName: "IMG_2231.jpg" },
        { uri: "file://PANO_2251.jpg", fileName: "PANO_2251.jpg" },
        { uri: "file://IMG_2260.MOV", fileName: "IMG_2260.MOV", type: "video" },
      ],
    });
    mockFileSize.mockImplementation((uri: string) => (uri.includes("PANO") ? 26 * MB : IMAGE_BYTES.length));
    await renderScreen();
    await screen.findByText("Weekend meetup");
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/events/event-1/uploads"));
    await waitFor(() =>
      expect(mockCreateUploadUrls).toHaveBeenCalledWith({
        path: { eventId: "event-1" },
        body: { files: [{ contentType: "image/jpeg", sizeBytes: IMAGE_BYTES.length, requestKey: REQUEST_KEY }] },
        signal: expect.any(Object),
        throwOnError: true,
      }),
    );
    expect(await screen.findByText("2 can’t be added")).toBeOnTheScreen();
  });

  test("offers to send the smallest that fit when there isn't room for all (08.6)", async () => {
    mockLaunchLibrary.mockResolvedValue({
      canceled: false,
      assets: [15, 24, 20].map((size) => ({ uri: `file://photo-${size}.jpg` })),
    });
    mockFileSize.mockImplementation((uri: string) => Number(uri.match(/(\d+)/)?.[1]) * MB);
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    await renderScreen({ event: openEvent({ usage: { members: 1, storageBytes: String(3 * 1024 ** 3 - 40 * MB) } }) });
    await screen.findByText("Weekend meetup");
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Add photos" }));

    expect(await screen.findByText("Only space for 2 of 3.")).toBeOnTheScreen();
    expect(
      screen.getByText(/The event has 40 MB left. Add the 2 smallest now, or delete some photos first./),
    ).toBeOnTheScreen();
    expect(mockCreateUploadUrls).not.toHaveBeenCalled();

    await user.press(screen.getByRole("button", { name: "Add 2" }));
    await waitFor(() =>
      expect(
        mockCreateUploadUrls.mock.calls[0][0].body.files.map((file: { sizeBytes: number }) => file.sizeBytes),
      ).toEqual([15 * MB, 20 * MB]),
    );
  });

  test("counts photos still in the tray against the room left (08.6)", async () => {
    mockLaunchLibrary
      .mockResolvedValueOnce({ canceled: false, assets: [{ uri: "file://photo-24.jpg" }] })
      .mockResolvedValueOnce({ canceled: false, assets: [{ uri: "file://photo-15.jpg" }] });
    mockFileSize.mockImplementation((uri: string) => Number(uri.match(/(\d+)/)?.[1]) * MB);
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    const sending = deferred<unknown>();
    mockUploadAsync.mockReturnValue(sending.promise);
    await renderScreen({ event: openEvent({ usage: { members: 1, storageBytes: String(3 * 1024 ** 3 - 30 * MB) } }) });
    await screen.findByText("Weekend meetup");
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Add photos" }));
    expect(await screen.findByText("Uploading 1 of 1")).toBeOnTheScreen();

    // 30 MB left on the roll, but 24 MB of it is still on its way.
    await user.press(screen.getByRole("button", { name: "Add photos" }));
    expect(await screen.findByText("No space for this photo.")).toBeOnTheScreen();
    expect(screen.getByText(/The event has 6 MB left/)).toBeOnTheScreen();
    expect(mockCreateUploadUrls).toHaveBeenCalledTimes(1);
    sending.resolve({ status: 200, body: "", headers: {} });
    await waitFor(() => expect(mockConfirmUploads).toHaveBeenCalled());
  });

  test("Pick again opens the library again instead of sending (08.6)", async () => {
    pickPhotos(3);
    mockFileSize.mockReturnValue(20 * MB);
    await renderScreen({ event: openEvent({ usage: { members: 1, storageBytes: String(3 * 1024 ** 3 - 10 * MB) } }) });
    await screen.findByText("Weekend meetup");
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Add photos" }));

    expect(await screen.findByText("No space for these.")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /^Send/ })).not.toBeOnTheScreen();
    // A finished JS animation is not proof that iOS dismissed its native modal.
    const nativeDismiss = nativeDismissOf("event-dialog");
    await user.press(screen.getByRole("button", { name: "Pick again" }));
    await waitFor(() => expect(screen.queryByTestId("event-dialog", { includeHiddenElements: true })).toBeNull());
    expect(mockLaunchLibrary).toHaveBeenCalledTimes(1);
    await act(async () => nativeDismiss());
    await waitFor(() => expect(mockLaunchLibrary).toHaveBeenCalledTimes(2));
    expect(mockCreateUploadUrls).not.toHaveBeenCalled();
  });

  test("a full event's shutter says Full; for an organizer it leads to selecting photos to delete", async () => {
    await renderScreen({
      photos: oneFrame,
      event: openEvent({ usage: { members: 1, storageBytes: "3221225472" } }),
    });

    expect(await screen.findByText("Full")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Add photos" })).not.toBeOnTheScreen();
    // The rest of the footer is the open one.
    expect(screen.getByRole("button", { name: "Save all photos to your phone" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Invite" })).toBeOnTheScreen();
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Full, no space left for photos. Free up space" }));
    expect(mockLaunchLibrary).not.toHaveBeenCalled();

    expect(await screen.findByRole("header", { name: "Delete photos to free up space?" })).toBeOnTheScreen();
    expect(screen.getByLabelText("Delete photos to free up space?")).toBeOnTheScreen();
    expect(mockPush).not.toHaveBeenCalled();
    await user.press(screen.getByRole("button", { name: "Select photos" }));

    await waitFor(() => expect(screen.queryByTestId("event-dialog", { includeHiddenElements: true })).toBeNull());
    expect(screen.getByText("Select photos")).toBeOnTheScreen();
    expect(mockPush).not.toHaveBeenCalled();
  });

  test("Not now closes the free-up sheet without selecting", async () => {
    await renderScreen({
      photos: oneFrame,
      event: openEvent({ usage: { members: 1, storageBytes: "3221225472" } }),
    });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Full, no space left for photos. Free up space" }));
    await user.press(await screen.findByRole("button", { name: "Not now" }));

    await waitFor(() => expect(screen.queryByTestId("event-dialog", { includeHiddenElements: true })).toBeNull());
    expect(screen.queryByText(SELECTING)).not.toBeOnTheScreen();
  });

  test("tells a participant on a full event who to ask when they press Full", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({
      photos: oneFrame,
      participants: [organizer, participant],
      event: openEvent({ usage: { members: 2, storageBytes: "3221225472" } }),
    });

    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Full, no space left for photos" }));
    expect(await screen.findByRole("header", { name: "No space left for photos" })).toBeOnTheScreen();
    expect(screen.getByText("You can delete your own, or ask Ada to delete some.")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Select photos" })).not.toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: "Ok" }));
    await waitFor(() => expect(screen.queryByTestId("event-dialog", { includeHiddenElements: true })).toBeNull());
    expect(screen.queryByText(SELECTING)).not.toBeOnTheScreen();
  });

  test("says plainly what didn't make it when the roll closes while sending, with no Retry (08.8)", async () => {
    pickPhotos(25);
    mockCreateUploadUrls
      .mockImplementationOnce(mintSlotPerFile())
      .mockRejectedValueOnce(createApiError("This event has closed.", { status: 403, code: "EVENT_GALLERY_CLOSED" }));
    await renderScreen();
    await screen.findByText("Weekend meetup");
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Add photos" }));

    expect(await screen.findByText("5 photos didn’t upload.")).toBeOnTheScreen();
    expect(
      screen.getByText("The event closed while they were uploading. Photos are deleted when an event closes."),
    ).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Send them again" })).not.toBeOnTheScreen();

    await user.press(screen.getByRole("button", { name: "Ok" }));
    await waitFor(() => expect(screen.queryByText("5 photos didn’t upload.")).not.toBeOnTheScreen());
  });

  test("uploads a HEIC photo as image/heic", async () => {
    mockLaunchLibrary.mockResolvedValue({ canceled: false, assets: [{ uri: "file://IMG_0001.HEIC" }] });
    await renderScreen();
    await screen.findByText("Weekend meetup");
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));

    await waitFor(() =>
      expect(mockCreateUploadUrls).toHaveBeenCalledWith({
        path: { eventId: "event-1" },
        body: { files: [{ contentType: "image/heic", sizeBytes: IMAGE_BYTES.length, requestKey: REQUEST_KEY }] },
        signal: expect.any(Object),
        throwOnError: true,
      }),
    );
  });

  test("opens the picker without asking for photo access, even when it was refused before", async () => {
    mockRequestLibraryPermission.mockResolvedValue({ granted: false });
    await renderScreen();
    await screen.findByText("Weekend meetup");
    await userEvent.setup().press(screen.getByRole("button", { name: "Add photos" }));

    await waitFor(() => expect(mockLaunchLibrary).toHaveBeenCalled());
    expect(mockRequestLibraryPermission).not.toHaveBeenCalled();
  });
});

describe("saving and deleting photos", () => {
  test("a frame pushed to the next page by a refresh stays closed when that page loads", async () => {
    const last = buildPhoto({ id: "photo-last", createdAt: fromNow(-2 * DAY) });
    const first = buildPhoto({ id: "photo-first", createdAt: fromNow(-DAY) });
    const newest = buildPhoto({ id: "photo-new", createdAt: fromNow(-1000) });
    const client = await renderScreen({ event: openEvent({ photoCount: 3 }), photos: [first, last] });
    const user = userEvent.setup();
    await user.press(await screen.findByLabelText("Photo 2, by You"));
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:photo-last:display");

    const refresh = deferred<unknown>();
    mockListPhotos.mockReturnValueOnce(refresh.promise).mockResolvedValue({
      data: { data: { items: [last], nextCursor: null } },
    });
    await act(async () => {
      void client.refetchQueries({ queryKey: eventsKeys.gallery("event-1") });
    });
    await waitFor(() => expect(mockListPhotos).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("photo-viewer-dialog")).toBeOnTheScreen();
    await act(async () => refresh.resolve({ data: { data: { items: [newest, first], nextCursor: "next" } } }));
    await waitFor(() => expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen());

    await fireEvent(screen.getByTestId("event-gallery"), "endReached");
    expect(await within(screen.getByTestId("event-gallery")).findByLabelText("Photo 1, by You")).toBeOnTheScreen();
    expect(mockListPhotos).toHaveBeenLastCalledWith(expect.objectContaining({ query: { limit: 100, cursor: "next" } }));
    expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen();
    await user.press(screen.getByLabelText("Photo 1, by You"));
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:photo-last:display");
  });

  test.each(["first", "next"])("a requested frame waits for the %s page to load", async (page) => {
    const target = buildPhoto({ id: "photo-target", createdAt: fromNow(-DAY) });
    const event = openEvent({ photoCount: 2 });
    mockDetailResponses({ event });
    const pending = deferred<unknown>();
    mockListPhotos.mockImplementation(({ query }: { query: { cursor?: string } }) =>
      page === "first" || query.cursor
        ? pending.promise
        : Promise.resolve({ data: { data: { items: [buildPhoto()], nextCursor: "next" } } }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    clients.push(client);
    client.setQueryData(eventsKeys.detail("event-1"), event);
    mockParams = { id: "event-1", resume: target.id };
    await render(
      <QueryClientProvider client={client}>
        <EventDetailScreen />
      </QueryClientProvider>,
    );
    if (page === "next") {
      await screen.findByLabelText("Photo 2, by You");
      await fireEvent(screen.getByTestId("event-gallery"), "endReached");
    }
    expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen();
    await act(async () => pending.resolve({ data: { data: { items: [target], nextCursor: null } } }));
    expect(await screen.findByTestId("photo-viewer-dialog")).toBeOnTheScreen();
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:photo-target:display");
  });

  test("reporting waits for the viewer to close, and cancelling the report opens the frame again", async () => {
    const client = await renderScreen({
      photos: [buildPhoto({ addedById: "user-2" })],
      participants: [organizer, participant],
    });
    const user = userEvent.setup();
    await user.press(await screen.findByLabelText("Photo 1, by Grace"));
    const dismissViewer = nativeDismissOf("photo-viewer-dialog");
    await user.press(screen.getByRole("button", { name: "More" }));
    const dismissMenu = nativeDismissOf("photo-menu-dialog");
    await user.press(screen.getByRole("button", { name: "Report this photo" }));
    await act(async () => dismissMenu());
    expect(mockPush).not.toHaveBeenCalled();
    await act(async () => dismissViewer());
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/events/[id]/report",
      params: { id: "event-1", photoId: "photo-1" },
    });
    expect(screen.queryByTestId("photo-viewer-dialog", { includeHiddenElements: true })).not.toBeOnTheScreen();

    mockParams = { id: "event-1", resume: "photo-1" };
    await screen.rerender(
      <QueryClientProvider client={client}>
        <EventDetailScreen />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:photo-1:display");
  });

  test("saving keeps the open frame on screen, even when the Photos prompt refetches the roll", async () => {
    const photos = [buildPhoto({ id: "photo-3" }), buildPhoto({ id: "photo-2" }), buildPhoto()];
    await renderScreen({ photos });
    const user = userEvent.setup();
    await user.press(await screen.findByLabelText("Photo 2, by You"));
    await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
    const original = screen.getByTestId("photo-viewer-photo").props.source[0];
    // iOS backgrounds the app for the permission prompt; returning refetches
    // every stale query, and the gallery comes back with re-signed URLs.
    mockRequestMediaPermission.mockImplementation(async () => {
      mockListPhotos.mockResolvedValue({
        data: {
          data: {
            items: photos.map((photo) => ({
              ...photo,
              url: `${photo.url}?resigned`,
              thumbnailUrl: `${photo.thumbnailUrl}?resigned`,
            })),
            nextCursor: null,
          },
        },
      });
      await act(async () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      return { status: "granted" };
    });
    const download = deferred<{ uri: string; delete: typeof mockDeleteDownload }>();
    mockDownloadFile.mockReturnValueOnce(download.promise);
    try {
      await user.press(screen.getByRole("button", { name: "Save to your phone" }));
      await waitFor(() => expect(mockListPhotos).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(mockDownloadFile).toHaveBeenCalledTimes(1));

      // Progress sits over the photo instead of shrinking it.
      expect(screen.getByTestId("photo-viewer-status")).toHaveStyle({ position: "absolute" });
      expect(screen.getByTestId("photo-viewer-photo").props.source[0]).toEqual(original);
      await act(async () => download.resolve({ uri: "file://temporary.jpg", delete: mockDeleteDownload }));
      expect(await screen.findByText("Saved to your phone.")).toBeOnTheScreen();

      // The same image, from the same request: nothing reloads, and the thumbnail is still underneath.
      expect(screen.getByTestId("photo-viewer-photo").props.source[0]).toEqual(original);
      expect(screen.getByTestId("photo-viewer-thumbnail").props.source[0].cacheKey).toBe("photo:photo-2:thumbnail");
      expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();
      expect(screen.queryByText("Couldn’t load this photo.")).not.toBeOnTheScreen();
      // Neighbours that mount later pick up the fresh URLs.
      expect(
        screen.getByTestId("photo-original-photo-3", { includeHiddenElements: true }).props.source[0].cacheKey,
      ).toBe("photo:photo-3:display");
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  test.each([
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"],
    ["image/heic", "heic"],
    ["image/heif", "heif"],
  ] as const)("saves %s originals under a local .%s filename through Asset.create", async (contentType, suffix) => {
    await renderScreen({ photos: [buildPhoto({ contentType, url: "https://bucket/original-key-without-extension" })] });
    const user = userEvent.setup();
    await user.press(await screen.findByLabelText("Photo 1, by You"));
    await user.press(screen.getByRole("button", { name: "Save to your phone" }));
    expect(await screen.findByText("Saved to your phone.")).toBeOnTheScreen();
    expect(mockCreateAsset).toHaveBeenCalledWith(temporaryFile("photo-1", suffix));
    expect(mockDeleteDownload).toHaveBeenCalledTimes(1);
  });

  test("Save all continues after a library write fails and cleans both temporary files", async () => {
    await renderScreen({ photos: [buildPhoto({ id: "photo-2" }), buildPhoto()] });
    mockCreateAsset.mockRejectedValueOnce(new Error("library write failed"));
    await saveAll(userEvent.setup());
    expect(await screen.findByText("1 of 2 saved. The rest didn’t save; try again.")).toBeOnTheScreen();
    expect(mockCreateAsset).toHaveBeenCalledTimes(2);
    expect(mockDeleteDownload).toHaveBeenCalledTimes(2);
  });

  test("renews a failed original automatically once, then offers manual retry if the new URL also fails", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await renderScreen({ photos: [buildPhoto({ displayUrl: null })] });
      const user = userEvent.setup();
      await user.press(await screen.findByLabelText("Photo 1, by You"));
      expect(screen.getByLabelText("Loading photo")).toBeOnTheScreen();
      await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
      expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();
      const refreshed = buildPhoto({ url: "https://cdn.example.com/original?renewed", displayUrl: null });
      mockFindPhoto.mockResolvedValue({ data: { data: refreshed } });
      const listFetches = mockListPhotos.mock.calls.length;
      await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", {
        nativeEvent: { error: "Failed https://private-bucket/photo?signature=secret" },
      });
      await waitFor(() => expect(screen.getByTestId("photo-viewer-photo").props.source[0].uri).toBe(refreshed.url));
      expect(screen.getByLabelText("Loading photo")).toBeOnTheScreen();
      expect(screen.queryByText("Couldn’t load this photo.")).not.toBeOnTheScreen();
      expect(warn).not.toHaveBeenCalled();
      const readsAfterRenewal = mockFindPhoto.mock.calls.length;
      await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", { nativeEvent: { error: "network" } });
      expect(screen.getByText("Couldn’t load this photo.")).toBeOnTheScreen();
      expect(screen.queryByTestId("photo-viewer-photo")).not.toBeOnTheScreen();
      expect(warn).toHaveBeenCalledWith("photo.viewer.load_failed", { photoId: "photo-1", reason: "image_error" });
      expect(mockFindPhoto).toHaveBeenCalledTimes(readsAfterRenewal);

      await user.press(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(screen.getByTestId("photo-viewer-photo").props.source[0].uri).toBe(refreshed.url));
      expect(screen.getByLabelText("Loading photo")).toBeOnTheScreen();
      // Only the open photo's link is renewed; the roll's pages aren't fetched again.
      expect(mockFindPhoto).toHaveBeenCalledWith(expect.objectContaining({ path: { photoId: "photo-1" } }));
      expect(mockListPhotos).toHaveBeenCalledTimes(listFetches);
      await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
      expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();
      await user.press(screen.getByRole("button", { name: "Save to your phone" }));
      await waitFor(() =>
        expect(mockDownloadFile).toHaveBeenCalledWith(
          refreshed.url,
          expect.objectContaining({ uri: temporaryFile("photo-1") }),
          { idempotent: true },
        ),
      );

      // The renewed link replaced the old one on the roll, so the frame opens with it next time.
      const dismissViewer = screen.getByTestId("photo-viewer-dialog").props.onDismiss;
      await user.press(screen.getByRole("button", { name: "Close photo" }));
      await act(async () => dismissViewer());
      await user.press(screen.getByLabelText("Photo 1, by You"));
      expect(screen.getByTestId("photo-viewer-photo").props.source[0].uri).toBe(refreshed.url);
    } finally {
      warn.mockRestore();
    }
  });

  test("a photo that fails offline says there's no connection", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await renderScreen({ photos: [buildPhoto({ displayUrl: null })] });
      const user = userEvent.setup();
      await user.press(await screen.findByLabelText("Photo 1, by You"));
      mockFindPhoto.mockRejectedValueOnce(createConnectionError(new Error("Network request failed")));
      await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", { nativeEvent: { error: "network" } });
      await act(async () => onlineManager.setOnline(false));

      expect(await screen.findByRole("alert")).toHaveTextContent("No connection");
    } finally {
      await act(async () => onlineManager.setOnline(true));
      warn.mockRestore();
    }
  });

  describe.each(["Save to your phone", "Share"])("%s without an answer", (name) => {
    const photos = [buildPhoto({ id: "second" }), buildPhoto({ id: "first" })];
    const failed = name === "Share" ? "Couldn’t share. Try again." : "Didn’t save. Try again.";
    /** The download breaks off, and then the request for a new link fails with this. */
    const pressWhile = async (error: Error) => {
      mockDownloadFile.mockRejectedValueOnce(new Error("Download failed"));
      await renderScreen({ photos });
      mockFindPhoto.mockRejectedValue(error);
      const user = userEvent.setup();
      await user.press(await screen.findByLabelText("Photo 2, by You"));
      await user.press(screen.getByRole("button", { name }));
    };

    test("says Everglow can't be reached when that is why, and keeps the photo", async () => {
      const noAnswer = createConnectionError(new Error("Network request failed"));
      await pressWhile(noAnswer);
      expect(await screen.findByText(getErrorMessage(noAnswer))).toBeOnTheScreen();
      expect(screen.queryByText(failed)).not.toBeOnTheScreen();
      expect(screen.getByTestId("photo-viewer-dialog")).toBeOnTheScreen();
    });

    test("says that it failed for any other reason", async () => {
      await pressWhile(createApiError("Server error", { status: 500 }));
      expect(await screen.findByText(failed)).toBeOnTheScreen();
    });
  });

  test("a failed URL refresh stays recoverable, and a retry finishing after Close never reopens the viewer", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await renderScreen({ photos: [buildPhoto({ displayUrl: null })] });
      const user = userEvent.setup();
      await user.press(await screen.findByLabelText("Photo 1, by You"));
      mockFindPhoto.mockRejectedValueOnce(new Error("offline"));
      await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", { nativeEvent: { error: "network" } });
      expect(await screen.findByText("Couldn’t load this photo.")).toBeOnTheScreen();
      mockFindPhoto.mockRejectedValueOnce(new Error("offline"));
      await user.press(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled());
      expect(screen.getByText("Couldn’t load this photo.")).toBeOnTheScreen();
      const pending = deferred<{ data: { data: ReturnType<typeof buildPhoto> } }>();
      mockFindPhoto.mockReturnValueOnce(pending.promise);
      await user.press(screen.getByRole("button", { name: "Try again" }));
      const dismissViewer = screen.getByTestId("photo-viewer-dialog").props.onDismiss;
      await user.press(screen.getByRole("button", { name: "Close photo" }));
      await act(async () => dismissViewer());
      pending.resolve({
        data: { data: buildPhoto({ url: "https://cdn.example.com/renewed", displayUrl: null }) },
      });
      await waitFor(() => expect(screen.getByLabelText("Photo 1, by You")).toBeOnTheScreen());
      expect(screen.queryByTestId("photo-viewer-photo")).not.toBeOnTheScreen();
      expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();
    } finally {
      warn.mockRestore();
    }
  });

  test("Save all saves every frame to Photos", async () => {
    await renderScreen({
      photos: [buildPhoto({ id: "photo-2", url: "https://cdn.example.com/2.jpg" }), buildPhoto()],
    });
    await screen.findByLabelText("Photo 2, by You");
    await saveAll(userEvent.setup());
    expect(await screen.findByText("2 photos saved to your phone.")).toBeOnTheScreen();
    expect(mockDownloadFile).toHaveBeenCalledWith(
      "https://cdn.example.com/2.jpg",
      expect.objectContaining({ uri: temporaryFile("photo-2") }),
      { idempotent: true },
    );
    expect(mockCreateAsset).toHaveBeenCalledTimes(2);
    // The library keeps its own copy, so the downloads don't pile up in the cache.
    expect(mockDeleteDownload).toHaveBeenCalledTimes(2);
  });

  test("saving asks only to add to Photos, and says so when that's refused", async () => {
    await renderScreen({ photos: oneFrame });
    mockRequestMediaPermission.mockResolvedValue({ status: "denied" });
    await saveAll(userEvent.setup());

    await waitFor(() =>
      expect(Alert.alert).toHaveBeenCalledWith(
        "No access to Photos",
        "Allow photo access in Settings to save photos.",
        expect.any(Array),
      ),
    );
    expect(mockRequestMediaPermission).toHaveBeenCalledWith(true, ["photo"]);
    expect(mockDownloadFile).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /unsaved/ })).not.toBeOnTheScreen();
  });

  test("Save all still saves once the listed links have expired, with a new link for each photo", async () => {
    await renderScreen({
      photos: [
        buildPhoto({ id: "photo-2", url: "https://cdn.example.com/photo-2?expired" }),
        buildPhoto({ url: "https://cdn.example.com/photo-1?expired" }),
      ],
    });
    // S3 refuses an expired link with a 403.
    mockDownloadFile.mockImplementation(async (url: string, destination: { uri: string }) => {
      if (url.endsWith("?expired")) throw new Error("UnableToDownload: response has status 403");
      return { uri: destination.uri, delete: mockDeleteDownload };
    });
    mockFindPhoto.mockImplementation(async ({ path }: { path: { photoId: string } }) => ({
      data: { data: buildPhoto({ id: path.photoId, url: `https://cdn.example.com/${path.photoId}?renewed` }) },
    }));
    await saveAll(userEvent.setup());

    expect(await screen.findByText("2 photos saved to your phone.")).toBeOnTheScreen();
    expect(mockFindPhoto).toHaveBeenCalledWith(expect.objectContaining({ path: { photoId: "photo-2" } }));
    expect(mockFindPhoto).toHaveBeenCalledWith(expect.objectContaining({ path: { photoId: "photo-1" } }));
    expect(mockCreateAsset).toHaveBeenCalledTimes(2);
    // Save all reads the roll once; each photo's link is renewed on its own, only when it's refused.
    expect(mockListPhotos).toHaveBeenCalledTimes(2);
  });

  test("Save all downloads fresh links as listed, with no read per photo", async () => {
    await renderScreen({ photos: [buildPhoto({ id: "photo-2" }), buildPhoto()] });
    await saveAll(userEvent.setup());

    expect(await screen.findByText("2 photos saved to your phone.")).toBeOnTheScreen();
    expect(mockFindPhoto).not.toHaveBeenCalled();
  });

  test("trying Save all again saves only the frames that didn't save, then starts over", async () => {
    await renderScreen({
      photos: [
        buildPhoto({ id: "photo-3", url: "https://cdn.example.com/3.jpg" }),
        buildPhoto({ id: "photo-2", url: "https://cdn.example.com/2.jpg" }),
        buildPhoto(),
      ],
    });
    mockCreateAsset.mockRejectedValueOnce(new Error("library write failed"));
    const user = userEvent.setup();
    await saveAll(user);
    expect(await screen.findByText("2 of 3 saved. The rest didn’t save; try again.")).toBeOnTheScreen();
    expect(mockCreateAsset).toHaveBeenCalledTimes(3);

    mockDownloadFile.mockClear();
    await saveAll(user);
    expect(await screen.findByText("Saved to your phone.")).toBeOnTheScreen();
    expect(mockDownloadFile).toHaveBeenCalledTimes(1);
    expect(mockDownloadFile).toHaveBeenCalledWith(
      "https://cdn.example.com/3.jpg",
      expect.objectContaining({ uri: temporaryFile("photo-3") }),
      { idempotent: true },
    );

    mockDownloadFile.mockClear();
    await saveAll(user);
    expect(await screen.findByText("3 photos saved to your phone.")).toBeOnTheScreen();
    expect(mockDownloadFile).toHaveBeenCalledTimes(3);
  });

  test("the viewer's Save waits while Save all runs", async () => {
    await renderScreen({ photos: [buildPhoto({ id: "photo-2" }), buildPhoto()] });
    const firstDownload = deferred<void>();
    mockDownloadFile.mockImplementationOnce(async (_url: string, destination: { uri: string }) => {
      await firstDownload.promise;
      return { uri: destination.uri, delete: mockDeleteDownload };
    });
    const user = userEvent.setup();
    await saveAll(user);
    expect(await screen.findByRole("button", { name: "Save all photos to your phone" })).toBeDisabled();
    expect(screen.getAllByText("Saving 0 of 2").length).toBeGreaterThan(0);

    await user.press(screen.getByLabelText("Photo 2, by You"));
    expect(screen.getByRole("button", { name: "Save to your phone" })).toBeDisabled();

    firstDownload.resolve();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save to your phone" })).toBeEnabled());
    expect(mockDownloadFile).toHaveBeenCalledTimes(2);
  });

  /** An older photo's thumbnail fails for good: once, then again on its one retry 1.5 seconds later. */
  const failThumbnailForGood = async () => {
    const thumbnail = await screen.findByTestId("photo-tile-photo");
    jest.useFakeTimers();
    try {
      await fireEvent(thumbnail, "error", missingPicture());
      // One failure could be an expired link: the photo isn't downloaded for it.
      expect(screen.queryByTestId("photo-tile-photo")).not.toBeOnTheScreen();
      await act(async () => {
        jest.advanceTimersByTime(2000);
      });
      await fireEvent(screen.getByTestId("photo-tile-photo"), "error", missingPicture());
    } finally {
      jest.useRealTimers();
    }
  };

  /** The open photo has no screen-sized copy either. */
  const failViewerCopy = () => fireEvent(screen.getByTestId("photo-viewer-photo"), "error", missingPicture());

  test("an older photo whose thumbnail was never written shows the original instead", async () => {
    const legacy = buildPhoto({
      id: "photo-legacy",
      url: "https://cdn.example.com/legacy.jpg",
      createdAt: fromNow(-DAY),
    });
    await renderScreen({ photos: [legacy] });
    await failThumbnailForGood();
    // Under the viewer's key for the original, so opening the photo doesn't download it again.
    expect(screen.getByTestId("photo-tile-photo").props.source).toEqual([
      { uri: legacy.url, cacheKey: "photo:photo-legacy:original" },
    ]);
    expect(screen.getByTestId("photo-tile-photo").props.priority).toBe("low");
    expect(screen.getByLabelText("Photo 1, by You")).toBeOnTheScreen();
    expect(mockDownloadFile).not.toHaveBeenCalled();

    await userEvent.setup().press(screen.getByLabelText("Photo 1, by You"));
    await failViewerCopy();
    expect(screen.getByTestId("photo-viewer-photo").props.source).toEqual([
      { uri: legacy.url, cacheKey: "photo:photo-legacy:original" },
    ]);
    // The viewer's thumbnail row falls back the same way.
    expect(screen.getAllByTestId("viewer-thumbnail-photo")[0]!.props.source).toEqual([
      { uri: legacy.url, cacheKey: "photo:photo-legacy:original" },
    ]);
  });

  test("a new HEIC photo shows its original at once, on its tile and in the viewer's thumbnail row", async () => {
    const heic = buildPhoto({
      id: "photo-heic",
      contentType: "image/heic",
      displayUrl: null,
      createdAt: fromNow(-60_000),
    });
    await renderScreen({ photos: [heic] });
    const original = [{ uri: heic.url, cacheKey: "photo:photo-heic:original" }];
    expect((await screen.findByTestId("photo-tile-photo")).props.source).toEqual(original);
    // Its thumbnail is never asked for, however long the tile stays up.
    jest.useFakeTimers();
    try {
      await act(async () => {
        jest.advanceTimersByTime(5 * 60_000);
      });
    } finally {
      jest.useRealTimers();
    }
    expect(screen.getByTestId("photo-tile-photo").props.source).toEqual(original);
    expect(screen.queryByTestId("photo-tile-photo-late", { includeHiddenElements: true })).not.toBeOnTheScreen();
    await userEvent.setup().press(screen.getByLabelText("Photo 1, by You"));
    expect(screen.getAllByTestId("viewer-thumbnail-photo")[0]!.props.source).toEqual(original);
  });

  test("a photo with no thumbnail link goes straight to the original", async () => {
    const unlinked = buildPhoto({ id: "photo-unlinked", thumbnailUrl: "" });
    await renderScreen({ photos: [unlinked] });
    expect((await screen.findByTestId("photo-tile-photo")).props.source).toEqual([
      { uri: unlinked.url, cacheKey: "photo:photo-unlinked:original" },
    ]);
  });

  test("a new photo waits for its thumbnail before downloading the original", async () => {
    const fresh = buildPhoto({ id: "photo-fresh", createdAt: fromNow(-60_000) });
    await renderScreen({ photos: [fresh] });
    await fireEvent(await screen.findByTestId("photo-tile-photo"), "error", missingPicture());
    // Still processing: the empty preview stays while the thumbnail is asked for again.
    expect(screen.queryByTestId("photo-tile-photo")).not.toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 1, by You")).toBeOnTheScreen();
  });

  test("a photo whose thumbnail and original both fail stays empty and still opens", async () => {
    const broken = buildPhoto({ id: "photo-broken", createdAt: fromNow(-DAY) });
    await renderScreen({ photos: [broken] });
    await failThumbnailForGood();
    expect(screen.getByTestId("photo-tile-photo").props.source[0].cacheKey).toBe("photo:photo-broken:original");
    jest.useFakeTimers();
    try {
      for (const delay of [2000, 5000, 10000]) {
        await fireEvent(screen.getByTestId("photo-tile-photo"), "error", missingPicture());
        expect(screen.queryByTestId("photo-tile-photo")).not.toBeOnTheScreen();
        await act(async () => {
          jest.advanceTimersByTime(delay);
        });
      }
      await fireEvent(screen.getByTestId("photo-tile-photo"), "error", missingPicture());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(screen.queryByTestId("photo-tile-photo")).not.toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
    await userEvent.setup().press(screen.getByLabelText("Photo 1, by You"));
    await failViewerCopy();
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].uri).toBe(broken.url);
    // Closed, the viewer is gone for good, and the empty preview opens it again.
    const dismissViewer = screen.getByTestId("photo-viewer-dialog").props.onDismiss;
    await userEvent.setup().press(screen.getByRole("button", { name: "Close photo" }));
    expect(screen.queryByTestId("photo-viewer-photo")).not.toBeOnTheScreen();
    await act(async () => dismissViewer());
    expect(screen.queryByTestId("photo-viewer-dialog", { includeHiddenElements: true })).not.toBeOnTheScreen();
    await userEvent.setup().press(screen.getByLabelText("Photo 1, by You"));
    expect(screen.getByTestId("photo-viewer-photo")).toBeOnTheScreen();
  });

  test("a frame opens full size, saves, and deletes after the slip", async () => {
    await renderScreen({
      photos: [buildPhoto()],
      event: openEvent({ usage: { members: 1, storageBytes: String(18 * 1024 ** 2) } }),
    });
    const user = userEvent.setup();
    const preview = await screen.findByTestId("photo-tile-photo");
    expect(preview.props.source).toEqual([{ uri: buildPhoto().thumbnailUrl, cacheKey: "photo:photo-1:thumbnail" }]);
    expect(screen.queryByTestId("photo-viewer-photo")).not.toBeOnTheScreen();
    expect(mockDownloadFile).not.toHaveBeenCalled();
    await user.press(await screen.findByLabelText("Photo 1, by You"));
    expect(screen.getByTestId("photo-viewer-photo")).toBeOnTheScreen();
    expect(screen.getByTestId("photo-viewer-photo").props.source).toEqual([
      {
        uri: buildPhoto().displayUrl,
        cacheKey: "photo:photo-1:display",
      },
    ]);

    await user.press(screen.getByRole("button", { name: "Save to your phone" }));
    await waitFor(() => expect(mockCreateAsset).toHaveBeenCalledWith(temporaryFile("photo-1")));

    mockDetailResponses({ photos: [] });
    // Delete is all your own photo has besides Save and Share, so no menu. It still asks first.
    expect(screen.queryByRole("button", { name: "More" })).not.toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: "Delete for everyone" }));
    expect(mockRemovePhoto).not.toHaveBeenCalled();
    await user.press(await screen.findByRole("button", { name: "Delete it" }));

    await waitFor(() =>
      expect(mockRemovePhoto).toHaveBeenCalledWith(
        expect.objectContaining({ path: { photoId: "photo-1" }, throwOnError: true }),
      ),
    );
    expect(await screen.findByText("Photo deleted.")).toBeOnTheScreen();
  });

  test.each([
    { who: "an organizer", me: "user-1", by: "user-2", accessLevel: "ORGANIZER", title: "They won’t see your photos." },
    {
      who: "a participant",
      me: "user-2",
      by: "user-1",
      accessLevel: "PARTICIPANT",
      title: "You won’t see their photos.",
    },
  ] as const)(
    "blocking from a photo tells $who what they will see here, and a double tap asks once",
    async ({ me, by, accessLevel, title }) => {
      mockUser = { id: me };
      await renderScreen({
        event: openEvent({ accessLevel }),
        participants: [organizer, participant],
        photos: [buildPhoto({ addedById: by })],
      });
      const user = userEvent.setup();
      await user.press(await screen.findByLabelText(/^Photo 1/));
      await user.press(within(screen.getByTestId("photo-viewer-dialog")).getByRole("button", { name: "More" }));
      const menu = screen.getByTestId("photo-menu-dialog", { includeHiddenElements: true });
      await user.press(within(menu).getByRole("button", { name: /^Block/ }));
      await act(async () => menu.props.onDismiss?.());

      expect(await screen.findByRole("header", { name: title })).toBeOnTheScreen();
      mockBlock.mockClear();
      const slip = within(screen.getByTestId("viewer-block-dialog"));
      await pressTwice(slip.getByRole("button", { name: /^Block/ }));
      expect(await screen.findByText(/ is blocked$/)).toBeOnTheScreen();
      expect(mockBlock).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    { who: "an organizer", me: "user-1", by: "user-1", event: "open", beside: "Delete for everyone", rows: [] },
    {
      who: "an organizer",
      me: "user-1",
      by: "user-2",
      event: "open",
      beside: "More",
      rows: ["Report this photo", "Block Grace", "Delete Grace Hopper’s photo"],
    },
    { who: "a participant", me: "user-2", by: "user-2", event: "open", beside: "Delete for everyone", rows: [] },
    {
      who: "a participant",
      me: "user-2",
      by: "user-1",
      event: "open",
      beside: "More",
      rows: ["Report this photo", "Block Ada"],
    },
    {
      who: "a viewer",
      me: "user-3",
      by: "user-1",
      event: "open",
      beside: "More",
      rows: ["Report this photo", "Block Ada"],
    },
    { who: "an organizer", me: "user-1", by: "user-1", event: "on hold", beside: null, rows: [] },
    {
      who: "an organizer",
      me: "user-1",
      by: "user-2",
      event: "on hold",
      beside: "More",
      rows: ["Report this photo", "Block Grace"],
    },
  ])("$who ($me) on a photo by $by, event $event, has $beside beside Share", async (seen) => {
    mockUser = { id: seen.me };
    await renderScreen({
      event: openEvent(seen.event === "on hold" ? { status: "UNDER_REVIEW" } : {}),
      participants: [organizer, participant, viewer],
      photos: [buildPhoto({ addedById: seen.by })],
    });
    const user = userEvent.setup();
    await user.press(await screen.findByLabelText(/^Photo 1/));
    const dialog = within(screen.getByTestId("photo-viewer-dialog"));
    for (const name of ["Delete for everyone", "More"]) {
      const button = dialog.queryByRole("button", { name });
      if (name === seen.beside) expect(button).toBeOnTheScreen();
      else expect(button).not.toBeOnTheScreen();
    }
    if (!seen.rows.length) return;
    await user.press(dialog.getByRole("button", { name: "More" }));
    const rows = within(screen.getByTestId("photo-menu-dialog")).getAllByRole("button", {
      name: /^(Report|Block|Delete)/,
    });
    expect(rows.map((row) => row.props.accessibilityLabel)).toEqual(seen.rows);
    const remove = rows.find((row) => /^Delete/.test(row.props.accessibilityLabel));
    if (!remove) return;
    const nativeDismiss = nativeDismissOf("photo-menu-dialog");
    await user.press(remove);
    await act(async () => nativeDismiss());
    expect(await screen.findByRole("button", { name: "Delete it" })).toBeOnTheScreen();
    expect(mockRemovePhoto).not.toHaveBeenCalled();
  });

  test("a participant can't delete someone else's photo", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ participants: [organizer, participant], photos: [buildPhoto({ addedById: "user-1" })] });
    await userEvent.setup().press(await screen.findByLabelText("Photo 1, by Ada"));
    expect(screen.getByRole("button", { name: "Save to your phone" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Delete for everyone" })).not.toBeOnTheScreen();
  });

  test.each([
    { who: "someone on the roll", participants: [organizer, participant], block: "Block Ada" },
    { who: "someone who left the roll", participants: [participant], block: null },
    {
      who: "someone already blocked",
      participants: [{ ...organizer, isBlockedByCaller: true }, participant],
      block: null,
    },
  ])(
    "a participant can report a frame by $who, and block only someone on the roll",
    async ({ participants, block }) => {
      mockUser = { id: "user-2" };
      await renderScreen({ participants, photos: [buildPhoto({ addedById: "user-1" })] });
      const user = userEvent.setup();
      await user.press(await screen.findByLabelText(/^Photo 1/));
      await user.press(screen.getAllByRole("button", { name: "More" })[0]);

      expect(await screen.findByRole("button", { name: "Report this photo" })).toBeOnTheScreen();
      if (block) expect(screen.getByRole("button", { name: block })).toBeOnTheScreen();
      else expect(screen.queryByRole("button", { name: /^Block/ })).not.toBeOnTheScreen();
    },
  );
});

/** Waits for the event's slip to go, then plays the native dismiss iOS sends once it has. */
const leaveSlipCloser = () => {
  const nativeDismiss = screen.getByTestId("event-dialog", { includeHiddenElements: true }).props.onDismiss;
  return async () => {
    await waitFor(() => expect(screen.queryByTestId("event-dialog", { includeHiddenElements: true })).toBeNull());
    await act(async () => nativeDismiss());
  };
};

describe("people and the menu", () => {
  test.each([
    [
      "created it",
      "user-2",
      "You can’t join again while Everglow is reviewing it. It still counts as one of your events until it ends.",
    ],
    ["didn't create it", "user-1", "You can’t join again while Everglow is reviewing it."],
  ])("leaving an event on hold, someone who %s", async (_, creatorId, words) => {
    mockUser = { id: "user-2" };
    await renderScreen({
      event: openEvent({ creatorId, status: "UNDER_REVIEW" }),
      participants: [organizer, participant],
      photos: oneFrame,
    });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    expect(await screen.findByText(words)).toBeOnTheScreen();
  });

  test("a participant leaves the roll from the menu", async () => {
    mockUser = { id: "user-2" };
    const client = await renderScreen({ participants: [organizer, participant], photos: oneFrame });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    const requests = [
      mockFindOne.mock.calls.length,
      mockListPhotos.mock.calls.length,
      mockGetParticipants.mock.calls.length,
    ];
    mockLeave.mockImplementation(async () => {
      const forbidden = createApiError("Membership is gone", { code: "FORBIDDEN", status: 403 });
      mockFindOne.mockRejectedValue(forbidden);
      mockListPhotos.mockRejectedValue(forbidden);
      mockGetParticipants.mockRejectedValue(forbidden);
      return {};
    });
    const slipClosed = leaveSlipCloser();
    await user.press(await screen.findByRole("button", { name: "Leave the event" }));

    await waitFor(() =>
      expect(mockLeave).toHaveBeenCalledWith({
        path: { eventId: "event-1" },
        query: { photos: "KEEP" },
        throwOnError: true,
      }),
    );
    await slipClosed();
    expect(mockReplace).toHaveBeenCalledWith("/events");
    // Home keeps the card, with the strip it had, while it goes.
    expect(takeLeftEvent()).toEqual({
      event: expect.objectContaining({ title: "Weekend meetup" }),
      photos: [
        {
          uri: oneFrame[0]!.thumbnailUrl,
          cacheKey: `photo:${oneFrame[0]!.id}:thumbnail`,
          fallback: { uri: oneFrame[0]!.url, cacheKey: `photo:${oneFrame[0]!.id}:original` },
          mayBeLate: false,
        },
      ],
    });
    expect([
      mockFindOne.mock.calls.length,
      mockListPhotos.mock.calls.length,
      mockGetParticipants.mock.calls.length,
    ]).toEqual(requests);
    expect(client.getQueryData(eventsKeys.detail("event-1"))).toBeUndefined();
    expect(client.getQueryData(eventsKeys.photos("event-1"))).toBeUndefined();
    expect(client.getQueryData(eventsKeys.participants("event-1"))).toBeUndefined();
    expect(Alert.alert).not.toHaveBeenCalled();
    // The evicted roll stays on screen until Home replaces it: no loading spinner in between.
    expect(screen.queryByLabelText("Loading")).not.toBeOnTheScreen();
    expect(screen.getByText("Weekend meetup")).toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 1, by Ada")).toBeOnTheScreen();
  });

  test("a double tap on Leave leaves once and goes Home, without an error", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ participants: [organizer, participant] });
    // As the API answers: whoever has left can't leave again.
    mockLeave
      .mockResolvedValueOnce({})
      .mockRejectedValue(createApiError("Not a member", { code: "NOT_A_MEMBER", status: 403 }));
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    const slipClosed = leaveSlipCloser();
    await pressTwice(await screen.findByRole("button", { name: "Leave the event" }));

    await slipClosed();
    expect(mockReplace).toHaveBeenCalledWith("/events");
    expect(screen.queryByRole("alert")).not.toBeOnTheScreen();
    expect(mockLeave).toHaveBeenCalledTimes(1);
  });

  test("Home waits for the leave slip to finish closing", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ participants: [organizer, participant] });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    const slipClosed = leaveSlipCloser();
    await user.press(await screen.findByRole("button", { name: "Leave the event" }));

    await waitFor(() => expect(mockLeave).toHaveBeenCalledTimes(1));
    // Replacing the screen while its slip is still closing crashes Android.
    expect(mockReplace).not.toHaveBeenCalled();
    await slipClosed();
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith("/events");
  });

  test("a leave that ends under another screen doesn't go Home over it", async () => {
    takeLeftEvent();
    mockUser = { id: "user-2" };
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });
    const leaving = deferred<object>();
    mockLeave.mockReturnValueOnce(leaving.promise);
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    const slipClosed = leaveSlipCloser();
    await user.press(await screen.findByRole("button", { name: "Leave the event" }));
    await waitFor(() => expect(mockLeave).toHaveBeenCalledTimes(1));

    mockInFront = false;
    await act(async () => leaving.resolve({}));
    await slipClosed();

    // The slip goes at once; Home waits until this screen is in front again.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Leave the event" })).toBeNull());
    expect(mockReplace).not.toHaveBeenCalled();
    expect(takeLeftEvent()).toBeNull();
  });

  test("leaving stops the roll's tray, and the slip can't be dismissed while the leave is on its way", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ participants: [organizer, { ...participant, photoCount: 1 }], photos: oneFrame });
    await act(async () => {
      addToQueue(
        "event-1",
        [
          {
            key: "left-behind",
            name: "Left behind",
            uri: "file://left-behind.jpg",
            contentType: "image/jpeg",
            sizeBytes: 3,
            status: { kind: "failed", reason: "interrupted" },
          },
        ],
        async () => undefined,
      );
    });
    const leaving = deferred<object>();
    mockLeave.mockReturnValueOnce(leaving.promise);
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    expect(screen.getByRole("header", { name: "What about your photo?" })).toBeOnTheScreen();
    expect(screen.getByText("It’s deleted for everyone. This can’t be undone.")).toBeOnTheScreen();
    const slipClosed = leaveSlipCloser();
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    await user.press(screen.getAllByRole("button", { name: "Dismiss" })[0]);

    expect(screen.getByRole("header", { name: "What about your photo?" })).toBeOnTheScreen();
    expect(mockLeave).toHaveBeenCalledTimes(1);
    expect(getQueue("event-1").items).toHaveLength(1);
    await act(async () => leaving.resolve({}));
    await slipClosed();
    expect(mockReplace).toHaveBeenCalledWith("/events");
    expect(getQueue("event-1").items).toEqual([]);
  });

  test("a failed Leave stays on the slip so the member can retry or stay", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ participants: [organizer, { ...participant, photoCount: 12 }], photos: oneFrame });
    mockLeave.mockRejectedValueOnce(createApiError("Could not leave", { status: 500 }));
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    await user.press(screen.getByRole("radio", { name: /Delete them/ }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
    expect(screen.getByRole("radio", { name: /Delete them/, checked: true })).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
    mockFindOne.mockResolvedValue({ data: { data: openEvent({ title: "Still joined" }) } });
    await fireEvent(screen.getByTestId("event-detail-refresh", { includeHiddenElements: true }), "refresh");
    expect(await screen.findByText("Still joined", { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 1, by Ada", { includeHiddenElements: true })).toBeOnTheScreen();
  });

  test("leaving with frames sends the choice, and staying sends nothing", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ participants: [organizer, { ...participant, photoCount: 12 }], photos: oneFrame });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    expect(screen.getByRole("header", { name: "What about your 12 photos?" })).toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: "Stay" }));
    expect(mockLeave).not.toHaveBeenCalled();
    expect(screen.queryByRole("header", { name: "What about your 12 photos?" })).not.toBeOnTheScreen();

    await user.press(screen.getByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    await user.press(screen.getByRole("radio", { name: /Delete them/ }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    await waitFor(() =>
      expect(mockLeave).toHaveBeenCalledWith({
        path: { eventId: "event-1" },
        query: { photos: "DELETE" },
        throwOnError: true,
      }),
    );
  });

  const noAnswer = () => new Promise(() => {});
  const failing = () => Promise.reject(createConnectionError(new Error("offline")));
  const openLeave = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
  };

  test.each([
    ["is still loading", noAnswer],
    ["failed to load", failing],
  ])("leaving while the people list %s asks about your photos all the same", async (_, people) => {
    mockUser = { id: "user-2" };
    await renderScreen({ participants: [organizer, participant], people, photos: oneFrame });
    const user = userEvent.setup();
    await openLeave(user);

    expect(screen.getByRole("header", { name: "What about your photos?" })).toBeOnTheScreen();
    await user.press(screen.getByRole("radio", { name: /Delete them/ }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    await waitFor(() =>
      expect(mockLeave).toHaveBeenCalledWith(expect.objectContaining({ query: { photos: "DELETE" } })),
    );
  });

  test("a people list from before your photo landed doesn't mean you have none", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({
      participants: [organizer, { ...participant, photoCount: 0 }],
      photos: [buildPhoto({ addedById: "user-2" })],
    });
    await screen.findByLabelText(/^Photo 1/);
    await openLeave(userEvent.setup());

    expect(screen.getByRole("header", { name: "What about your photos?" })).toBeOnTheScreen();
  });

  test("a suspended event, where the people list counts none for anyone, asks about your photos", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({
      event: openEvent({ status: "SUSPENDED" }),
      participants: [organizer, { ...participant, photoCount: 0 }],
    });
    await openLeave(userEvent.setup());

    expect(screen.getByRole("header", { name: "What about your photos?" })).toBeOnTheScreen();
  });

  test("a photo that is still being sent may land, so leaving asks although the list says none", async () => {
    mockUser = { id: "user-2" };
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    mockFileSize.mockReturnValue(3);
    mockUploadAsync.mockReturnValueOnce(new Promise(() => {}));
    await renderScreen({ participants: [organizer, { ...participant, photoCount: 0 }], photos: oneFrame });
    const file = { key: "k", name: "IMG_1", uri: "file://a.jpg", contentType: "image/jpeg" as const, sizeBytes: 3 };
    await act(async () => addToQueue("event-1", [{ ...file, status: { kind: "waiting" } }], async () => undefined));
    await waitFor(() => expect(getQueue("event-1").items[0]?.status.kind).toBe("sending"));
    await openLeave(userEvent.setup());

    expect(screen.getByRole("header", { name: "What about your photos?" })).toBeOnTheScreen();
  });

  test.each([
    ["has closed", { galleryState: "CLOSED" }],
    ["hasn't opened", { galleryState: "UPCOMING", galleryOpensAt: fromNow(2 * DAY) }],
  ] as const)("an event that %s has no photos to ask about, whatever the people list does", async (_, state) => {
    mockUser = { id: "user-2" };
    await renderScreen({ event: openEvent(state), participants: [organizer, participant], people: noAnswer });
    const user = userEvent.setup();
    if (state.galleryState === "CLOSED")
      await user.press(await screen.findByRole("button", { name: "Leave the event" }));
    else await openLeave(user);

    expect(screen.getByRole("header", { name: "Leave Weekend meetup?" })).toBeOnTheScreen();
    expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
  });

  test("an organizer keeps Leave while the people list hasn't loaded, unless the event says they're alone", async () => {
    const event = openEvent({ usage: { members: 5, storageBytes: "0" } });
    await renderScreen({ event, people: failing, photos: oneFrame });
    await openLeave(userEvent.setup());
    expect(screen.getByRole("header", { name: "What about your photos?" })).toBeOnTheScreen();
  });

  test("an organizer who is alone has no Leave while the people list loads", async () => {
    await renderScreen({ people: noAnswer, photos: oneFrame });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));

    expect(screen.getByRole("button", { name: "End now" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Leave the event" })).not.toBeOnTheScreen();
  });

  test("a closed roll does not ask about frames that are already gone", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({
      event: openEvent({ galleryState: "CLOSED" }),
      participants: [organizer, { ...participant, photoCount: 12 }],
    });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Leave the event" }));
    expect(screen.getByText("It has closed, so you can’t join it again.")).toBeOnTheScreen();
    expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    await waitFor(() =>
      expect(mockLeave).toHaveBeenCalledWith({
        path: { eventId: "event-1" },
        query: { photos: "KEEP" },
        throwOnError: true,
      }),
    );
  });

  test("the last organizer alone has no Leave on an open roll", async () => {
    await renderScreen({ participants: [organizer], photos: oneFrame });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));

    expect(screen.getByRole("button", { name: "End now" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Leave the event" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Delete the event" })).not.toBeOnTheScreen();
  });

  test("the last organizer with others is sent to People instead of leaving", async () => {
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));

    expect(await screen.findByRole("header", { name: "Every event needs an organizer" })).toBeOnTheScreen();
    expect(screen.getByText("Make someone else an organizer in People first, then you can leave.")).toBeOnTheScreen();
    expect(mockLeave).not.toHaveBeenCalled();

    await user.press(screen.getByRole("button", { name: "People" }));
    expect(mockPush).toHaveBeenCalledWith("/events/event-1/people");
    expect(mockLeave).not.toHaveBeenCalled();
  });

  test("Stay on the need-organizer slip closes it without leaving", async () => {
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    await user.press(await screen.findByRole("button", { name: "Stay" }));

    await waitFor(() => expect(screen.queryByTestId("event-dialog", { includeHiddenElements: true })).toBeNull());
    expect(mockLeave).not.toHaveBeenCalled();
  });

  test("People from the menu opens the people screen", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "People" }));

    expect(mockPush).toHaveBeenCalledWith("/events/event-1/people");
  });

  test("an organizer opens roll settings from the menu", async () => {
    await renderScreen({ photos: oneFrame });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Event settings" }));
    expect(mockPush).toHaveBeenCalledWith("/events/event-1/settings");
  });

  test("the organizer menu lists settings and cut, not envelope or People; Leave only with others", async () => {
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));

    // The footer sends the envelope and the band opens People, so the menu doesn't repeat them.
    expect(screen.queryByRole("button", { name: "Send the invite" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "People" })).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Event settings" })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "End now" })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Leave the event" })).toBeOnTheScreen();
    // Delete stays in Event settings until the roll closes.
    expect(screen.queryByRole("button", { name: "Delete the event" })).not.toBeOnTheScreen();
  });

  test("an upcoming roll's last organizer alone gets Cut and no Leave", async () => {
    await renderScreen({
      event: openEvent({ galleryState: "UPCOMING", galleryOpensAt: fromNow(2 * DAY) }),
      participants: [organizer],
    });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));

    expect(screen.getByRole("button", { name: "End now" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Leave the event" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Delete the event" })).not.toBeOnTheScreen();
  });

  test("an upcoming roll's last organizer with others still sees Leave", async () => {
    await renderScreen({
      event: openEvent({ galleryState: "UPCOMING", galleryOpensAt: fromNow(2 * DAY) }),
      participants: [organizer, participant],
    });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Event menu" }));

    expect(screen.getByRole("button", { name: "End now" })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Leave the event" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Delete the event" })).not.toBeOnTheScreen();
  });

  test("a co-organizer on an open roll can open the leave slip", async () => {
    await renderScreen({ participants: [organizer, coOrganizer, participant], photos: [] });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));

    expect(await screen.findByRole("header", { name: /Leave / })).toBeOnTheScreen();
    expect(screen.queryByRole("header", { name: "Every event needs an organizer" })).not.toBeOnTheScreen();
    expect(mockLeave).not.toHaveBeenCalled();
  });

  // The API doesn't count a co-organizer who is suspended, and the app can't say that they are.
  test("an organizer refused although the event has another is asked to make one more", async () => {
    await renderScreen({ participants: [organizer, coOrganizer, participant], photos: [] });
    mockLeave.mockRejectedValueOnce(createApiError("", { status: 422, code: "LAST_ORGANIZER" }));
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    await user.press(screen.getByRole("button", { name: "Leave the event" }));
    await screen.findByRole("header", { name: /Leave / });
    await user.press(screen.getByRole("button", { name: "Leave the event" }));

    expect(
      await screen.findByText("Every event needs an organizer. Make one more person an organizer, then try again."),
    ).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test("End event now opens the cut screen once the menu has gone", async () => {
    await renderScreen({ photos: oneFrame });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Event menu" }));
    // iOS drops a modal presented over one that is still closing.
    const nativeDismiss = screen.getByTestId("event-dialog", { includeHiddenElements: true }).props.onDismiss;
    await user.press(screen.getByRole("button", { name: "End now" }));

    await waitFor(() => expect(screen.queryByTestId("event-dialog", { includeHiddenElements: true })).toBeNull());
    expect(mockPush).not.toHaveBeenCalled();
    await act(async () => nativeDismiss());
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/events/[id]/end-early", params: { id: "event-1" } });
    expect(mockDeactivate).not.toHaveBeenCalled();
  });

  test("the people band opens the people screen", async () => {
    await renderScreen({
      event: openEvent({ usage: { members: 2, storageBytes: "0" } }),
      participants: [organizer, participant],
      photos: oneFrame,
    });
    await userEvent.setup().press(await screen.findByRole("button", { name: "2 people in the event" }));

    expect(mockPush).toHaveBeenCalledWith("/events/event-1/people");
  });

  test.each([
    { who: "a participant", userId: "user-2", notice: "Report sent · photo hidden for you" },
    { who: "an organizer, who still sees it", userId: "user-1", notice: "Report sent" },
  ])("a sent frame report says so on the roll for $who (10.4)", async ({ userId, notice }) => {
    mockUser = { id: userId };
    mockParams = { id: "event-1", reported: "frame" };
    await renderScreen({ participants: [organizer, participant], photos: oneFrame });

    expect(await screen.findByText(notice)).toBeOnTheScreen();
  });
});

test("a roll that fails to load says so in place and offers Try again and Back", async () => {
  mockFindOne.mockRejectedValue(new Error("Event missing"));
  mockGetParticipants.mockResolvedValue({ data: { data: [] } });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  await render(
    <QueryClientProvider client={client}>
      <EventDetailScreen />
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("header", { name: "Couldn’t load this event" })).toBeOnTheScreen();
  expect(screen.getByText("Didn’t load")).toBeOnTheScreen();
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(mockBack).not.toHaveBeenCalled();

  mockFindOne.mockResolvedValue({ data: { data: openEvent() } });
  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Weekend meetup")).toBeOnTheScreen();
});

test("Back leaves a roll that failed to load", async () => {
  mockFindOne.mockRejectedValue(new Error("Event missing"));
  mockGetParticipants.mockResolvedValue({ data: { data: [] } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  await render(
    <QueryClientProvider client={client}>
      <EventDetailScreen />
    </QueryClientProvider>,
  );

  await userEvent.setup().press(await screen.findByRole("button", { name: "Back" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("an event that can't reach Everglow says so, with Try again and Back", async () => {
  mockFindOne.mockRejectedValue(createConnectionError(new Error("Network request failed")));
  mockGetParticipants.mockResolvedValue({ data: { data: [] } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  await render(
    <QueryClientProvider client={client}>
      <EventDetailScreen />
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t reach Everglow. Try again in a moment.");
  expect(screen.getByRole("button", { name: "Back" })).toBeOnTheScreen();
  mockFindOne.mockResolvedValue({ data: { data: openEvent() } });
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Weekend meetup")).toBeOnTheScreen();
});

describe("opening an event Home already lists", () => {
  const openFromHome = async (event = openEvent({ photoCount: 5 })) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    clients.push(client);
    client.setQueryData(eventsKeys.list("user-1"), [buildEvent({ id: "another" }), event]);
    await render(
      <QueryClientProvider client={client}>
        <EventDetailScreen />
      </QueryClientProvider>,
    );
  };

  test("shows it at once, with empty tiles where its photos will be, and asks for everything together", async () => {
    const [event, photos, people] = [deferred<unknown>(), deferred<unknown>(), deferred<unknown>()];
    mockFindOne.mockReturnValue(event.promise);
    mockListPhotos.mockReturnValue(photos.promise);
    mockGetParticipants.mockReturnValue(people.promise);
    await openFromHome();

    expect(screen.getByText("Weekend meetup")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Back" })).toBeOnTheScreen();
    expect(screen.getByTestId("gallery-waiting").children).toHaveLength(5);
    expect(screen.queryByTestId("screen-state-loading")).not.toBeOnTheScreen();
    expect(mockFindOne).toHaveBeenCalledTimes(1);
    expect(mockListPhotos).toHaveBeenCalledTimes(1);
    expect(mockGetParticipants).toHaveBeenCalledTimes(1);

    await act(async () => photos.resolve({ data: { data: { items: oneFrame, nextCursor: null } } }));
    expect(await screen.findByLabelText(/^Photo 5/)).toBeOnTheScreen();
    expect(screen.queryByTestId("gallery-waiting")).not.toBeOnTheScreen();
  });

  test("gives a viewer a viewer's controls before the people have loaded", async () => {
    mockFindOne.mockReturnValue(deferred<unknown>().promise);
    mockListPhotos.mockReturnValue(deferred<unknown>().promise);
    mockGetParticipants.mockReturnValue(deferred<unknown>().promise);
    await openFromHome(openEvent({ photoCount: 5, accessLevel: "VIEWER" }));

    expect(screen.getByRole("button", { name: "Save all photos to your phone" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Add photos" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Invite" })).not.toBeOnTheScreen();
  });

  test("keeps it on screen when nothing can be reached, and says so where its photos would be", async () => {
    const failure = createConnectionError(new Error("Network request failed"));
    mockFindOne.mockRejectedValue(failure);
    mockListPhotos.mockRejectedValue(failure);
    mockGetParticipants.mockRejectedValue(failure);
    await openFromHome();

    expect(await screen.findByRole("alert")).toHaveTextContent("Can’t reach Everglow. Try again in a moment.");
    expect(screen.getByText("Weekend meetup")).toBeOnTheScreen();

    mockDetailResponses({ event: openEvent({ photoCount: 1, title: "Renamed meetup" }), photos: oneFrame });
    await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Renamed meetup")).toBeOnTheScreen();
    expect(await screen.findByLabelText(/^Photo 1/)).toBeOnTheScreen();
  });

  test.each([403, 404])("doesn't keep showing it once the server answers %i", async (status) => {
    const refused = refusalOf(status);
    mockFindOne.mockRejectedValue(refused);
    mockListPhotos.mockRejectedValue(refused);
    mockGetParticipants.mockRejectedValue(refused);
    await openFromHome();

    expect(await screen.findByRole("header", { name: "You can’t open this event" })).toBeOnTheScreen();
    expect(screen.queryByText("Weekend meetup")).not.toBeOnTheScreen();
  });
});

test("an event Home doesn't have can be left while it loads", async () => {
  mockFindOne.mockReturnValue(deferred<unknown>().promise);
  mockGetParticipants.mockReturnValue(deferred<unknown>().promise);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  await render(
    <QueryClientProvider client={client}>
      <EventDetailScreen />
    </QueryClientProvider>,
  );

  expect(screen.getByTestId("screen-state-loading")).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("photos that fail to load say so in the gallery's place and try again", async () => {
  await renderScreen({
    event: openEvent({ photoCount: 1 }),
    photosError: createApiError("Server error", { status: 500 }),
  });

  expect(await screen.findByText("Didn’t load")).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  expect(screen.getByText("Weekend meetup")).toBeOnTheScreen();

  mockListPhotos.mockResolvedValue({ data: { data: { items: oneFrame, nextCursor: null } } });
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByLabelText(/Photo 1, by You/)).toBeOnTheScreen();
  expect(screen.queryByText("Didn’t load")).not.toBeOnTheScreen();
});

test("photos that can't reach Everglow say so in the gallery's place", async () => {
  await renderScreen({
    event: openEvent({ photoCount: 1 }),
    photosError: createConnectionError(new Error("Network request failed")),
  });

  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t reach Everglow. Try again in a moment.");
});

test.each([403, 404])("an event that answers %i says so after one request", async (status) => {
  const refused = refusalOf(status);
  mockFindOne.mockRejectedValue(refused);
  mockListPhotos.mockRejectedValue(refused);
  mockGetParticipants.mockRejectedValue(refused);
  // The app's own client: which failures it asks again about is what this is about.
  const client = makeQueryClient();
  clients.push(client);
  client.setQueryData(eventsKeys.list("user-1"), [openEvent()]);
  await render(
    <QueryClientProvider client={client}>
      <EventDetailScreen />
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("header", { name: "You can’t open this event" })).toBeOnTheScreen();
  expect(screen.queryByText("Weekend meetup")).not.toBeOnTheScreen();
  expect(mockFindOne).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back to your events" }));
  expect(mockDismissTo).toHaveBeenCalledWith("/events");
});

test.each([403, 404])("a refresh the server answers with %i takes the event off the page", async (status) => {
  await renderScreen();
  await screen.findByText("Weekend meetup");
  const refused = refusalOf(status);
  mockFindOne.mockRejectedValue(refused);
  mockListPhotos.mockRejectedValue(refused);
  mockGetParticipants.mockRejectedValue(refused);
  await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");

  expect(await screen.findByRole("header", { name: "You can’t open this event" })).toBeOnTheScreen();
  expect(screen.queryByText("Weekend meetup")).not.toBeOnTheScreen();
});

test.each([
  ["a server error", createApiError("Server error", { status: 500 })],
  ["a login that can't be checked", createSignInCheckError(new Error("Auth0 is busy"))],
  ["no answer though the phone has a network", createConnectionError(new Error("Network request failed"))],
])("a refresh that fails with %s keeps the roll on screen and says so", async (_what, error) => {
  await renderScreen();
  await screen.findByText("Weekend meetup");
  mockFindOne.mockRejectedValue(error);
  await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");
  expect(await screen.findByText("Couldn’t refresh. Pull to try again.")).toBeOnTheScreen();
  expect(screen.getByText("Weekend meetup")).toBeOnTheScreen();
  expect(screen.queryByTestId("screen-state-error")).not.toBeOnTheScreen();
  expect(mockBack).not.toHaveBeenCalled();
});

test("a refresh offline keeps the roll on screen and says you're offline", async () => {
  await renderScreen();
  await screen.findByText("Weekend meetup");
  await act(async () => onlineManager.setOnline(false));
  try {
    await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");
    expect(await screen.findByText("You’re offline. Pull to refresh when you’re back.")).toBeOnTheScreen();
    expect(screen.getByText("Weekend meetup")).toBeOnTheScreen();
  } finally {
    await act(async () => onlineManager.setOnline(true));
  }
});

test("a refresh nothing answers in time isn't asked again, and the photos stay", async () => {
  // The app's own client: which failures it asks again about is what this is about.
  await renderScreen({ client: makeQueryClient(), event: openEvent({ photoCount: 1 }), photos: oneFrame });
  await screen.findByLabelText(/^Photo 1/);
  const timedOut = toApiError({ request: {}, code: "ECONNABORTED", message: "timeout of 10000ms exceeded" });
  for (const read of [mockFindOne, mockListPhotos, mockGetParticipants]) read.mockClear().mockRejectedValue(timedOut);
  await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");

  expect(await screen.findByText("Couldn’t refresh. Pull to try again.")).toBeOnTheScreen();
  expect(screen.getByLabelText(/^Photo 1/)).toBeOnTheScreen();
  expect(screen.getByText("Weekend meetup")).toBeOnTheScreen();
  expect(mockFindOne).toHaveBeenCalledTimes(1);
  expect(mockListPhotos).toHaveBeenCalledTimes(1);
});

describe("a next page of photos that doesn't come", () => {
  const older = buildPhoto({ id: "photo-old", createdAt: fromNow(-2 * DAY) });
  const cursorOf = ([{ query }]: [{ query: { cursor?: string } }]) => query.cursor;

  /** The first page answers and says there is another; `next` answers that one. */
  const renderWithMore = async (next: () => Promise<unknown>) => {
    const client = await renderScreen({ event: openEvent({ photoCount: 2 }), photos: oneFrame });
    await screen.findByLabelText(/^Photo 2/);
    mockListPhotos.mockImplementation(({ query }: { query: { cursor?: string } }) =>
      query.cursor ? next() : Promise.resolve({ data: { data: { items: oneFrame, nextCursor: "next" } } }),
    );
    await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");
    await waitFor(() => expect(mockListPhotos).toHaveBeenCalledTimes(2));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    mockListPhotos.mockClear();
    return client;
  };

  /** The message is still there, and the only spinner is the one in its button. */
  const expectTrying = async (message: string) => {
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeBusy());
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getAllByLabelText("Loading")).toHaveLength(1);
  };

  test("shows a spinner under the photos while it loads for the first time, and no message", async () => {
    const first = deferred<unknown>();
    await renderWithMore(() => first.promise);
    await fireEvent(screen.getByTestId("event-gallery"), "endReached");
    expect(await screen.findByLabelText("Loading")).toBeOnTheScreen();
    expect(screen.queryByRole("alert")).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();

    await act(async () => first.resolve({ data: { data: { items: [older], nextCursor: null } } }));
    expect(await screen.findByLabelText(/^Photo 1/)).toBeOnTheScreen();
    expect(screen.queryByLabelText("Loading")).not.toBeOnTheScreen();
  });

  test("says so under the photos, and Try again asks for that page alone while the message stays", async () => {
    const again = deferred<unknown>();
    const andAgain = deferred<unknown>();
    const next = jest
      .fn()
      .mockRejectedValueOnce(createConnectionError(new Error("Network request failed")))
      .mockReturnValueOnce(again.promise)
      .mockReturnValueOnce(andAgain.promise);
    await renderWithMore(next);
    await fireEvent(screen.getByTestId("event-gallery"), "endReached");

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load more photos");
    expect(screen.getByLabelText(/^Photo 2/)).toBeOnTheScreen();
    // The list says it again when the words take the spinner's place.
    await fireEvent(screen.getByTestId("event-gallery"), "endReached");
    expect(next).toHaveBeenCalledTimes(1);

    await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
    await expectTrying("Couldn’t load more photos");
    expect(mockListPhotos.mock.calls.map(cursorOf)).toEqual(["next", "next"]);

    await act(async () => again.reject(createConnectionError(new Error("Network request failed"))));
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).not.toBeBusy());
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load more photos");

    await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
    await expectTrying("Couldn’t load more photos");
    await act(async () => andAgain.resolve({ data: { data: { items: [older], nextCursor: null } } }));
    expect(await screen.findByLabelText(/^Photo 1/)).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
  });

  test("the message's room stays until the new photos are drawn, so the photos above don't move", async () => {
    const next = jest
      .fn()
      .mockRejectedValueOnce(createConnectionError(new Error("Network request failed")))
      .mockResolvedValueOnce({
        data: {
          data: { items: Array.from({ length: 12 }, (_, i) => ({ ...older, id: `old-${i}` })), nextCursor: null },
        },
      });
    await renderWithMore(next);
    const grid = screen.getByTestId("event-gallery");
    const foot = () => screen.getByTestId("event-gallery-foot");
    await fireEvent(grid, "contentSizeChange", 390, 2000);
    await fireEvent(grid, "endReached");
    await screen.findByText("Couldn’t load more photos");
    await fireEvent(foot(), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 131 } } });
    expect(foot()).not.toHaveStyle({ minHeight: 131 });

    await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("Couldn’t load more photos")).not.toBeOnTheScreen());
    expect(foot()).toHaveStyle({ minHeight: 131 });

    await fireEvent(grid, "contentSizeChange", 390, 2500);
    expect(foot()).not.toHaveStyle({ minHeight: 131 });
  });

  test("a reload behind that failure keeps its message, and doesn't say that a refresh failed", async () => {
    const next = jest.fn().mockRejectedValueOnce(createConnectionError(new Error("Network request failed")));
    const client = await renderWithMore(next);
    await fireEvent(screen.getByTestId("event-gallery"), "endReached");
    await screen.findByText("Couldn’t load more photos");

    const reload = deferred<unknown>();
    mockListPhotos.mockReturnValue(reload.promise);
    await act(async () => void client.invalidateQueries());
    await expectTrying("Couldn’t load more photos");
    expect(screen.getByLabelText(/^Photo 2/)).toBeOnTheScreen();

    await act(async () => reload.resolve({ data: { data: { items: oneFrame, nextCursor: null } } }));
    await waitFor(() => expect(screen.queryByLabelText("Loading")).not.toBeOnTheScreen());
    expect(screen.queryByText(/^Couldn’t/)).not.toBeOnTheScreen();
  });

  test("refused, it takes the photos away and doesn't speak of more", async () => {
    await renderWithMore(() => Promise.reject(createApiError("No", { status: 403, code: "FORBIDDEN" })));
    await fireEvent(screen.getByTestId("event-gallery"), "endReached");
    await waitFor(() => expect(screen.queryByLabelText(/^Photo 2/)).not.toBeOnTheScreen());
    expect(screen.queryByText("Couldn’t load more photos")).not.toBeOnTheScreen();
  });

  test.each([
    ["loads", async () => ({ data: { data: { items: [older], nextCursor: "after" } } })],
    ["fails", () => Promise.reject(createConnectionError(new Error("Network request failed")))],
  ])("an end reached twice offline asks for one page once the phone is back, also when it %s", async (_what, next) => {
    await renderWithMore(next);
    try {
      await act(async () => onlineManager.setOnline(false));
      await fireEvent(screen.getByTestId("event-gallery"), "endReached");
      await screen.findByText(/^You’re offline/);
      // The footer's new height makes the list say it again.
      await fireEvent(screen.getByTestId("event-gallery"), "endReached");
    } finally {
      await act(async () => onlineManager.setOnline(true));
    }
    await waitFor(() => expect(mockListPhotos.mock.calls.map(cursorOf)).toContain("next"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(mockListPhotos.mock.calls.map(cursorOf).filter(Boolean)).toEqual(["next"]);
  });

  test.each([
    ["with nothing else waiting", false],
    ["behind a reload that waits too", true],
  ])("offline, %s, says that more photos come once the phone is back, and loads them", async (_what, reloads) => {
    const client = await renderWithMore(async () => ({ data: { data: { items: [older], nextCursor: null } } }));
    try {
      await act(async () => onlineManager.setOnline(false));
      if (reloads) {
        await act(async () => void client.invalidateQueries());
        await screen.findByText(/^You’re offline/);
      }
      await fireEvent(screen.getByTestId("event-gallery"), "endReached");
      expect(await screen.findByText("You’re offline. More photos load when you’re back.")).toBeOnTheScreen();
    } finally {
      await act(async () => onlineManager.setOnline(true));
    }
    expect(await screen.findByLabelText(/^Photo 1/)).toBeOnTheScreen();
    expect(screen.queryByText(/^You’re offline/)).not.toBeOnTheScreen();
  });
});

test("photos that couldn't be refreshed say so under them, with a Try again that shows it is trying", async () => {
  await renderScreen({ event: openEvent({ photoCount: 1 }), photos: oneFrame });
  await screen.findByLabelText(/^Photo 1/);
  mockListPhotos.mockRejectedValue(createApiError("Server error", { status: 500 }));
  await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");
  expect(await screen.findByText("Couldn’t refresh the photos")).toBeOnTheScreen();

  const again = deferred<unknown>();
  mockListPhotos.mockReturnValue(again.promise);
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeBusy());
  expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t refresh the photos");
  await act(async () => again.resolve({ data: { data: { items: oneFrame, nextCursor: null } } }));
  await waitFor(() => expect(screen.queryByLabelText("Loading")).not.toBeOnTheScreen());
  expect(screen.queryByText("Couldn’t refresh the photos")).not.toBeOnTheScreen();
  expect(screen.getByLabelText(/^Photo 1/)).toBeOnTheScreen();
});

describe("a reload behind the photos, with nobody asking for it", () => {
  const two = [
    buildPhoto({ id: "photo-2", createdAt: fromNow(-DAY) }),
    buildPhoto({ id: "photo-1", createdAt: fromNow(-2 * DAY) }),
  ];
  const reloadFailing = async (client: QueryClient, error: unknown, what = [mockFindOne, mockListPhotos]) => {
    what.forEach((mock) => mock.mockRejectedValue(error));
    await act(async () => {
      await client.refetchQueries({ queryKey: eventsKeys.detail("event-1") });
      await client.refetchQueries({ queryKey: eventsKeys.gallery("event-1") });
      // The page hears of it a moment later.
      await new Promise((told) => setTimeout(told, 20));
    });
  };
  const failures: [string, unknown][] = [
    ["gets no answer", createConnectionError(new Error("Network request failed"))],
    ["fails on the server", createApiError("Server error", { status: 500 })],
    ["finds the server down", createApiError("Service unavailable", { status: 503 })],
  ];

  test.each(failures)("leaves the open photo alone when it %s", async (_how, error) => {
    const client = await renderScreen({ photos: two });
    const user = userEvent.setup();
    await user.press(await screen.findByLabelText("Photo 2, by You"));

    await reloadFailing(client, error);
    expect(client.getQueryState(eventsKeys.detail("event-1"))?.status).toBe("error");
    expect(screen.getByTestId("photo-viewer-dialog")).toBeOnTheScreen();

    await user.press(screen.getByRole("button", { name: "Close photo" }));
    await user.press(screen.getByLabelText("Photo 1, by You"));
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:photo-1:display");
  });

  test("keeps a selection, and a save under way goes on to the last photo", async () => {
    const client = await renderScreen({ photos: two });
    const user = userEvent.setup();
    await screen.findByLabelText("Photo 2, by You");
    await user.press(screen.getByRole("button", { name: "Select" }));
    await user.press(screen.getByLabelText("Photo 2, by You"));
    await user.press(screen.getByLabelText("Photo 1, by You"));
    const first = deferred<unknown>();
    mockDownloadFile.mockReturnValueOnce(first.promise);
    await user.press(screen.getByRole("button", { name: "Save 2" }));
    await waitFor(() => expect(mockDownloadFile).toHaveBeenCalledTimes(1));

    await reloadFailing(client, createConnectionError(new Error("Network request failed")));
    expect(screen.getByText("2 selected")).toBeOnTheScreen();

    await act(async () => first.resolve({ uri: "file://cache/first.jpg", delete: mockDeleteDownload }));
    expect(await screen.findByText("2 photos saved to your phone.")).toBeOnTheScreen();
    expect(mockCreateAsset).toHaveBeenCalledTimes(2);
  });

  test.each([
    [403, "the event", [mockFindOne]],
    [404, "the event", [mockFindOne]],
    [403, "its photos", [mockListPhotos]],
    [404, "its photos", [mockListPhotos]],
  ])("closes the open photo when the server answers %i for %s", async (status, _what, refused) => {
    const client = await renderScreen({ photos: two });
    await userEvent.setup().press(await screen.findByLabelText("Photo 2, by You"));

    await reloadFailing(client, refusalOf(status), refused);
    await waitFor(() => expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen());
    expect(screen.queryByLabelText("Photo 2, by You")).not.toBeOnTheScreen();
  });

  test("a refusal of Save all takes the photos off the page at once, which then says why", async () => {
    await renderScreen({ photos: two });
    await screen.findByLabelText("Photo 2, by You");
    mockListPhotos.mockRejectedValue(refusalOf(403));
    const answer = deferred<unknown>();
    mockFindOne.mockReturnValue(answer.promise);

    await userEvent.setup().press(screen.getByRole("button", { name: "Save all photos to your phone" }));

    await waitFor(() => expect(screen.queryByLabelText(/^Photo \d/)).not.toBeOnTheScreen());
    await act(async () => answer.reject(refusalOf(403)));
    expect(await screen.findByText("You can’t open this event")).toBeOnTheScreen();
    expect(mockDownloadFile).not.toHaveBeenCalled();
  });

  test.each([
    ["answers normally", () => Promise.resolve({ data: { data: openEvent({ photoCount: 2 }) } })],
    ["gets no answer", () => Promise.reject(createConnectionError(new Error("Network request failed")))],
    ["fails on the server", () => Promise.reject(createApiError("Server error", { status: 500 }))],
  ])("a refusal of Save all with an event that %s brings the photos back once they answer", async (_how, event) => {
    await renderScreen({ event: openEvent({ photoCount: 2 }), photos: two });
    await screen.findByLabelText("Photo 2, by You");
    mockFindOne.mockImplementation(event);
    mockListPhotos.mockRejectedValueOnce(refusalOf(403));

    await userEvent.setup().press(screen.getByRole("button", { name: "Save all photos to your phone" }));

    // The first time, for Save all, and once more.
    await waitFor(() => expect(mockListPhotos).toHaveBeenCalledTimes(3));
    expect(await screen.findByLabelText("Photo 2, by You")).toBeOnTheScreen();
  });

  test.each([
    ["stay refused", refusalOf(403), "You don't have access to that."],
    [
      "get no answer",
      createConnectionError(new Error("Network request failed")),
      "Can’t reach Everglow. Try again in a moment.",
    ],
    ["fail on the server", createApiError("Server error", { status: 500 }), "Something went wrong. Try again."],
  ])("a refusal of Save all with photos that then %s ends in words and Try again, once", async (_how, error, words) => {
    const client = await renderScreen({ event: openEvent({ photoCount: 2 }), photos: two });
    await screen.findByLabelText("Photo 2, by You");
    // There are more photos after these.
    await act(async () =>
      client.setQueryData<Gallery>(eventsKeys.gallery("event-1"), (list) => ({
        ...list!,
        pages: list!.pages.map((page) => ({ ...page, nextCursor: "next" })),
      })),
    );
    mockListPhotos.mockReset().mockRejectedValueOnce(refusalOf(403)).mockRejectedValue(error);

    await userEvent.setup().press(screen.getByRole("button", { name: "Save all photos to your phone" }));

    expect(await screen.findByText(words)).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Try again" })).toBeOnTheScreen();
    // The list reports its end again whenever the footer changes, and nobody may be listening then.
    screen.getByTestId("event-gallery").props.onEndReached?.();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(mockListPhotos).toHaveBeenCalledTimes(2);

    mockListPhotos.mockReset().mockResolvedValue({ data: { data: { items: two, nextCursor: null } } });
    await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Photo 2, by You")).toBeOnTheScreen();
  });

  const noAnswer = createConnectionError(new Error("Network request failed"));
  const serverError = createApiError("Server error", { status: 500 });
  const both = [mockFindOne, mockListPhotos];
  const refusals: [string, unknown, number, typeof both][] = [
    ["the event, then no answer", noAnswer, 403, [mockFindOne]],
    ["the event, then a server error", serverError, 404, [mockFindOne]],
    ["the event and its photos, then no answer", noAnswer, 403, both],
    ["its photos, then no answer", noAnswer, 404, [mockListPhotos]],
    ["its photos, then a server error", serverError, 403, [mockListPhotos]],
  ];
  test.each(refusals)(
    "a refusal of %s: the photos stay away until the server answers with them",
    async (_what, next, status, what) => {
      const client = await renderScreen({ photos: two });
      await screen.findByLabelText("Photo 2, by You");

      await reloadFailing(client, refusalOf(status), what);
      expect(screen.queryByLabelText(/^Photo \d/)).not.toBeOnTheScreen();
      await reloadFailing(client, next, what);
      expect(screen.queryByLabelText(/^Photo \d/)).not.toBeOnTheScreen();
      // It says what is wrong, with a way to ask again.
      expect(screen.getByRole("button", { name: "Try again" })).toBeOnTheScreen();

      mockDetailResponses({ photos: two });
      await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByLabelText("Photo 2, by You")).toBeOnTheScreen();
    },
  );

  test("an account that may see nothing for now: the photos stay away, and Home keeps the event for later", async () => {
    const client = await renderScreen({ photos: two });
    await screen.findByLabelText("Photo 2, by You");
    await reloadFailing(client, createApiError("Refused", { status: 403, code: "ACCOUNT_SUSPENDED" }));
    expect(screen.queryByLabelText(/^Photo \d/)).not.toBeOnTheScreen();
    await reloadFailing(client, noAnswer);
    expect(screen.queryByLabelText(/^Photo \d/)).not.toBeOnTheScreen();
    expect(client.getQueryData(eventsKeys.list("user-1"))).toHaveLength(1);

    mockDetailResponses({ photos: two });
    await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Photo 2, by You")).toBeOnTheScreen();
  });

  test("joining again after a refusal brings the photos back, also when a filter was on", async () => {
    const people = [
      { ...organizer, photoCount: 2 },
      { ...participant, photoCount: 1 },
    ];
    // The app's own client: what loaded within the last minute isn't asked for again.
    const client = await renderScreen({ client: makeQueryClient(), photos: two, participants: people });
    await screen.findByLabelText("Photo 2, by You");
    const user = userEvent.setup();
    await user.press(screen.getByTestId("gallery-filter"));
    await user.press(await screen.findByRole("button", { name: /Added by/ }));
    await user.press(await screen.findByRole("checkbox", { name: /Filter by Grace Hopper/ }));
    await user.press(screen.getByRole("button", { name: "Done" }));
    await user.press(screen.getByRole("button", { name: "Apply" }));
    for (const mock of both) mock.mockRejectedValue(refusalOf(403));
    await fireEvent(await screen.findByTestId("event-detail-refresh"), "refresh");
    expect(await screen.findByRole("header", { name: "You can’t open this event" })).toBeOnTheScreen();
    await screen.unmount();

    mockDetailResponses({ photos: two, participants: people });
    mockJoin.mockResolvedValue({ data: { data: openEvent({ photoCount: 2 }) } });
    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = await renderHook(() => useJoinEventMutation(), { wrapper });
    await act(async () => void (await result.current.mutateAsync({ invitationUrl: "token" })));
    await unmount();
    await render(<EventDetailScreen />, { wrapper });
    expect(await screen.findByLabelText("Photo 2, by You")).toBeOnTheScreen();
  });

  test("a refused event stays away when its page is opened again without an answer, and is off Home's list", async () => {
    const client = await renderScreen({ photos: two });
    await screen.findByLabelText("Photo 2, by You");
    await reloadFailing(client, createApiError("Refused", { status: 403, code: "FORBIDDEN" }), [mockFindOne]);
    expect(client.getQueryData(eventsKeys.list("user-1"))).toEqual([]);

    await screen.unmount();
    mockFindOne.mockRejectedValue(noAnswer);
    await render(
      <QueryClientProvider client={client}>
        <EventDetailScreen />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("button", { name: "Try again" })).toBeOnTheScreen();
    expect(screen.queryByText("Weekend meetup")).not.toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Photo \d/)).not.toBeOnTheScreen();
  });
});

test("the refresh spinner shows for a pull, not for a reload nobody asked for", async () => {
  const client = await renderScreen({ photos: oneFrame });
  await screen.findByLabelText(/^Photo 1/);
  const spinning = () => screen.getByTestId("event-detail-refresh").props.refreshing as boolean;
  const answer = { data: { data: openEvent({ photoCount: 1 }) } };

  const quiet = deferred<unknown>();
  mockFindOne.mockReturnValue(quiet.promise);
  await act(async () => {
    void client.invalidateQueries();
    await new Promise((told) => setTimeout(told, 20));
  });
  expect(client.isFetching()).toBeGreaterThan(0);
  expect(spinning()).toBe(false);
  await act(async () => quiet.resolve(answer));

  const pulled = deferred<unknown>();
  mockFindOne.mockReturnValue(pulled.promise);
  await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");
  expect(spinning()).toBe(true);
  await act(async () => pulled.resolve(answer));
  await waitFor(() => expect(spinning()).toBe(false));
});

test("pull-to-refresh reloads the roll", async () => {
  await renderScreen();
  await screen.findByText("Weekend meetup");
  const pending = deferred<unknown>();
  mockFindOne.mockReturnValue(pending.promise);
  await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");
  pending.resolve({ data: { data: openEvent({ title: "Refreshed meetup" }) } });
  expect(await screen.findByText("Refreshed meetup")).toBeOnTheScreen();
});

test("the focused tray keeps uploaded rows through refresh, then navigation starts a fresh visit", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  mockDetailResponses();
  mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
  const upload = deferred<{ status: number; body: string; headers: object }>();
  mockUploadAsync.mockReturnValueOnce(upload.promise);
  const content = () => (
    <QueryClientProvider client={client}>
      <UploadsScreen />
    </QueryClientProvider>
  );
  const view = await render(content());
  const picked = (key: string) => ({
    key,
    name: key,
    uri: `file://${key}.jpg`,
    contentType: "image/jpeg" as const,
    sizeBytes: IMAGE_BYTES.length,
    status: { kind: "waiting" as const },
  });
  const completed = buildPhoto({ id: "photo-new-1" });
  const refresh = async () => {
    mockListPhotos.mockResolvedValue({ data: { data: { items: [completed], nextCursor: null } } });
    await client.invalidateQueries({ queryKey: eventsKeys.photos("event-1") });
  };
  await act(async () => {
    addToQueue("event-1", [picked("First")], refresh);
  });
  await waitFor(() => expect(mockUploadAsync).toHaveBeenCalledTimes(1));
  await act(async () => upload.resolve({ status: 200, body: "", headers: {} }));
  await waitFor(() => expect(screen.getByLabelText("First, Uploaded")).toBeOnTheScreen());
  expect(screen.queryByText("No uploads.")).not.toBeOnTheScreen();
  expect(screen.getByRole("header", { name: /1 uploaded\./ })).toHaveTextContent("1 uploaded.");
  expect(screen.getByTestId("upload-row-photo", { includeHiddenElements: true }).props.source).toEqual([
    { uri: completed.thumbnailUrl, cacheKey: `photo:${completed.id}:thumbnail` },
  ]);

  // Focus cleanup also runs on a system back gesture, without requiring a button handler.
  mockUploadsFocused = false;
  await view.rerender(content());
  const nextUpload = deferred<{ status: number; body: string; headers: object }>();
  mockUploadAsync.mockReturnValueOnce(nextUpload.promise);
  await act(async () => {
    addToQueue("event-1", [picked("Next")], refresh);
  });
  mockUploadsFocused = true;
  await view.rerender(content());
  expect(screen.queryByLabelText(/First,/)).not.toBeOnTheScreen();
  expect(screen.getByLabelText(/Next,/)).toBeOnTheScreen();
  await act(async () => nextUpload.resolve({ status: 200, body: "", headers: {} }));
  await waitFor(() => expect(screen.getByText("1 uploaded.")).toBeOnTheScreen());
});

test.each([
  ["suspended", { status: "SUSPENDED" as const }],
  ["closed", { galleryState: "CLOSED" as const }],
  ["upcoming", { galleryState: "UPCOMING" as const }],
])("the %s roll's tray never requests or displays cached or local photo previews", async (_name, state) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  const event = openEvent(state);
  mockFindOne.mockResolvedValue({ data: { data: event } });
  client.setQueryData(eventsKeys.detail("event-1"), event);
  client.setQueryData(eventsKeys.photos("event-1"), oneFrame);
  addToQueue(
    "event-1",
    [
      {
        key: "local",
        name: "Local",
        uri: "file://private.jpg",
        contentType: "image/jpeg",
        sizeBytes: 3,
        status: { kind: "failed", reason: "interrupted" },
      },
    ],
    async () => undefined,
  );
  await render(
    <QueryClientProvider client={client}>
      <UploadsScreen />
    </QueryClientProvider>,
  );
  expect(await screen.findByLabelText("Local, Didn’t upload · interrupted")).toBeOnTheScreen();
  expect(mockListPhotos).not.toHaveBeenCalled();
  expect(screen.queryAllByTestId("upload-row-photo", { includeHiddenElements: true })).toHaveLength(0);
});

describe("a still grid", () => {
  const photos = Array.from({ length: 9 }, (_, index) =>
    buildPhoto({ id: `photo-${index}`, createdAt: fromNow(-DAY - index * 1000) }),
  );

  test("marking a photo and opening the menu leave the other tiles alone", async () => {
    await renderScreen({ event: openEvent({ photoCount: photos.length }), photos });
    const user = userEvent.setup();
    await holdAndSelect(user, await screen.findByLabelText("Photo 9, by You"));

    mockTileRenders.length = 0;
    await user.press(screen.getByLabelText("Photo 5, by You"));
    expect(screen.getByLabelText("Photo 5, by You")).toBeSelected();
    expect(mockTileRenders).toEqual(["Photo 5, by You"]);

    await user.press(screen.getByRole("button", { name: "Cancel" }));
    mockTileRenders.length = 0;
    await user.press(screen.getByTestId("event-menu-button"));
    expect(mockTileRenders).toEqual([]);
  });

  test("starting to select renders only the photo held, and it ticks", async () => {
    await renderScreen({ event: openEvent({ photoCount: photos.length }), photos });
    const held = await screen.findByLabelText("Photo 9, by You");
    mockTileRenders.length = 0;
    mockTick.mockClear();
    await holdAndSelect(userEvent.setup(), held);
    expect(screen.getByLabelText("Photo 9, by You")).toBeSelected();
    expect(new Set(mockTileRenders)).toEqual(new Set(["Photo 9, by You"]));
    expect(mockTick).toHaveBeenCalledTimes(1);
  });

  /** Until the page has drawn an answer: the query cache tells it a moment later. */
  const drawn = () => new Promise((resolve) => setTimeout(resolve, 20));

  /** The list read again, with every link signed anew, as the server does. */
  const readAgain = async (client: QueryClient, items: ReturnType<typeof buildPhoto>[], photoCount = items.length) => {
    mockFindOne.mockResolvedValue({ data: { data: openEvent({ photoCount }) } });
    mockListPhotos.mockResolvedValue({
      data: {
        data: {
          items: items.map((photo) => ({
            ...photo,
            url: `${photo.url}?again`,
            thumbnailUrl: `${photo.thumbnailUrl}?again`,
          })),
          nextCursor: null,
        },
      },
    });
    mockTileRenders.length = 0;
    mockTileMounts.length = 0;
    await act(async () => {
      await client.invalidateQueries();
      await drawn();
    });
  };

  test("reading the list again renders no tile when nothing changed", async () => {
    const client = await renderScreen({ event: openEvent({ photoCount: photos.length }), photos });
    await screen.findByLabelText("Photo 9, by You");
    await readAgain(client, photos);
    expect(mockListPhotos).toHaveBeenCalledTimes(2);
    expect(mockTileRenders).toEqual([]);
  });

  test("a photo that arrives is the only one drawn, and the others keep their numbers", async () => {
    const client = await renderScreen({ event: openEvent({ photoCount: photos.length }), photos });
    await screen.findByLabelText("Photo 9, by You");
    await readAgain(client, [buildPhoto({ id: "photo-new", createdAt: fromNow(-1000) }), ...photos]);
    expect(await screen.findByLabelText("Photo 10, by You")).toBeOnTheScreen();
    expect(mockTileMounts).toEqual(["Photo 10, by You"]);
    expect(new Set(mockTileRenders)).toEqual(new Set(["Photo 10, by You"]));
  });

  test("a photo that goes leaves the others where they were built", async () => {
    const client = await renderScreen({ event: openEvent({ photoCount: photos.length }), photos });
    await screen.findByLabelText("Photo 9, by You");
    await readAgain(client, photos.slice(1));
    await waitFor(() => expect(screen.queryByLabelText("Photo 9, by You")).not.toBeOnTheScreen());
    expect(mockTileMounts).toEqual([]);
  });

  test("the next page renders none of the photos above it", async () => {
    const older = buildPhoto({ id: "photo-old", createdAt: fromNow(-2 * DAY) });
    const client = await renderScreen({ event: openEvent({ photoCount: photos.length + 1 }), photos });
    await screen.findByLabelText("Photo 10, by You");
    mockListPhotos.mockImplementation(async ({ query }: { query: { cursor?: string } }) => ({
      data: { data: query.cursor ? { items: [older], nextCursor: null } : { items: photos, nextCursor: "next" } },
    }));
    mockTileRenders.length = 0;
    await act(async () => {
      await client.refetchQueries();
      await drawn();
    });
    await fireEvent(screen.getByTestId("event-gallery"), "endReached");
    expect(await screen.findByLabelText("Photo 1, by You")).toBeOnTheScreen();
    expect(new Set(mockTileRenders)).toEqual(new Set(["Photo 1, by You"]));
  });

  // The list says its end is reached once, not again when a reload ends.
  test("the next page still comes when the end is reached during a reload", async () => {
    const older = buildPhoto({ id: "photo-old", createdAt: fromNow(-2 * DAY) });
    const firstPage = { data: { data: { items: photos, nextCursor: "next" } } };
    const client = await renderScreen({ event: openEvent({ photoCount: photos.length + 1 }), photos });
    await screen.findByLabelText("Photo 10, by You");
    mockListPhotos.mockResolvedValue(firstPage);
    await act(async () => {
      await client.refetchQueries();
      await drawn();
    });

    const reload = deferred<unknown>();
    mockListPhotos.mockImplementation(({ query }: { query: { cursor?: string } }) =>
      query.cursor ? Promise.resolve({ data: { data: { items: [older], nextCursor: null } } }) : reload.promise,
    );
    await act(async () => {
      void client.invalidateQueries();
      await drawn();
    });
    await fireEvent(screen.getByTestId("event-gallery"), "endReached");
    expect(screen.queryByLabelText("Photo 1, by You")).not.toBeOnTheScreen();
    await act(async () => reload.resolve(firstPage));
    expect(await screen.findByLabelText("Photo 1, by You")).toBeOnTheScreen();
  });

  test("a spoken hint names what a photo offers, until selecting starts", async () => {
    jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(true);
    await renderScreen({ event: openEvent({ photoCount: photos.length }), photos });
    const held = await screen.findByLabelText("Photo 9, by You");
    expect(held).toHaveProp("accessibilityHint", "Use actions to save, share or select it.");
    await holdAndSelect(userEvent.setup(), held);
    await waitFor(() => expect(screen.getByLabelText("Photo 5, by You").props.accessibilityHint).toBeUndefined());
  });

  test("upload progress renders only the tile that is uploading", async () => {
    mockFileSize.mockReturnValue(100);
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    mockUploadAsync.mockReturnValue(deferred<unknown>().promise);
    pickPhotos(2);
    await renderScreen({ event: openEvent({ photoCount: photos.length }), photos });
    await userEvent.setup().press(await screen.findByRole("button", { name: "Add photos" }));
    await waitFor(() => expect(mockUploadProgress.size).toBe(2));
    await act(async () => mockUploadProgress.get("file://photo-0.jpg")!({ bytesSent: 10 }));

    mockTileRenders.length = 0;
    const blur = () =>
      screen
        .getAllByTestId("photo-tile-photo", { includeHiddenElements: true })
        .map((photo) => photo.props.blurRadius as number | undefined);
    const before = blur();
    await act(async () => mockUploadProgress.get("file://photo-0.jpg")!({ bytesSent: 60 }));
    expect(mockTileRenders).toHaveLength(1);
    expect(blur().filter((radius, index) => radius !== before[index])).toHaveLength(1);
  });
});

describe("a photo's actions for a screen reader", () => {
  const choose = async (name: string) =>
    fireEvent(await screen.findByLabelText(/^Photo 1/), "accessibilityAction", { nativeEvent: { actionName: name } });

  const theirs = {
    participants: [organizer, participant],
    photos: [buildPhoto({ id: "theirs", addedById: "user-2" })],
  };

  test("Delete asks first", async () => {
    await renderScreen(theirs);
    await choose("delete");
    expect(await screen.findByRole("button", { name: "Delete it" })).toBeOnTheScreen();
    expect(mockRemovePhoto).not.toHaveBeenCalled();
  });

  test("Block asks first, and says when it is done", async () => {
    await renderScreen(theirs);
    await screen.findByLabelText("Photo 1, by Grace");
    await choose("block");
    await userEvent.setup().press(await screen.findByRole("button", { name: "Block Grace" }));
    expect(await screen.findByText("Grace Hopper is blocked")).toBeOnTheScreen();
  });

  test("Report opens the report for that photo", async () => {
    await renderScreen(theirs);
    await choose("report");
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/events/[id]/report",
      params: { id: "event-1", photoId: "theirs", from: "grid" },
    });
  });

  test("Save saves the photo", async () => {
    await renderScreen(theirs);
    await choose("save");
    await waitFor(() => expect(mockCreateAsset).toHaveBeenCalledTimes(1));
  });
});

describe("what a photo offers", () => {
  const others = {
    "a participant's": buildParticipant({ userId: "pat", name: "Pat Moss", accessLevel: "PARTICIPANT" }),
    "another organizer's": buildParticipant({ userId: "olga", name: "Olga Berg", accessLevel: "ORGANIZER" }),
    "someone's who left": null,
    "someone's who was removed": null,
    "a deleted account's": null,
    "someone's I blocked": buildParticipant({
      userId: "bo",
      name: "Bo Lind",
      accessLevel: "PARTICIPANT",
      isBlockedByCaller: true,
    }),
  };
  const roles = { viewer, participant, organizer };
  const cases = (Object.keys(roles) as (keyof typeof roles)[]).flatMap((role) =>
    (["my own", ...Object.keys(others)] as ("my own" | keyof typeof others)[]).flatMap((whose) =>
      (["open", "on hold"] as const).map((event) => ({ role, whose, event })),
    ),
  );

  /** The rule, written out apart from the app's own. */
  const allowed = ({ role, whose, event }: (typeof cases)[number]) => {
    const mine = whose === "my own";
    const owner = mine ? null : others[whose];
    const rows: string[] = [];
    if (!mine) rows.push("Report this photo");
    if (owner && whose !== "someone's I blocked") rows.push(`Block ${owner.name.split(" ")[0]}`);
    if (event === "open" && (mine || role === "organizer"))
      rows.push(mine ? "Delete for everyone" : owner ? `Delete ${owner.name}’s photo` : "Delete this photo");
    return rows;
  };

  test.each(cases)("$whose photo to $role, event $event: held, open and to a screen reader", async (row) => {
    const { role, whose, event } = row;
    const me = roles[role];
    mockUser = { id: me.userId };
    const addedById = {
      "my own": me.userId,
      "a participant's": "pat",
      "another organizer's": "olga",
      // Out of the event, either way: only their id is left.
      "someone's who left": "left",
      "someone's who was removed": "removed",
      "a deleted account's": null,
      "someone's I blocked": "bo",
    }[whose];
    await renderScreen({
      event: openEvent(event === "on hold" ? { status: "UNDER_REVIEW" } : {}),
      participants: [me, ...Object.values(others).filter((other) => other !== null)],
      photos: [buildPhoto({ addedById })],
    });
    const rows = allowed(row);
    const everything = ["Save to your phone", "Share", "Select", ...rows];

    const tile = await screen.findByLabelText(/^Photo 1/);
    await waitFor(() =>
      expect(tile.props.accessibilityActions.map(({ label }: { label: string }) => label)).toEqual(everything),
    );

    await fireEvent(tile, "longPress");
    const labels = (within_: ReturnType<typeof within>) =>
      within_
        .getAllByRole("button")
        .map((button) => button.props.accessibilityLabel)
        .filter((label) => label !== "Dismiss" && label !== "Close");
    expect(labels(within(screen.getByTestId("hold-preview")))).toEqual(everything);

    // The open photo has Save and Share on its bar, and the rest under More; Delete alone takes More's place.
    await fireEvent.press(screen.getByRole("imagebutton", { name: /^Photo by/ }));
    const viewer = within(screen.getByTestId("photo-viewer-dialog"));
    expect(viewer.getByRole("button", { name: "Save to your phone" })).toBeOnTheScreen();
    const more = viewer.queryByRole("button", { name: "More" });
    if (more) await fireEvent.press(more);
    const menu = screen.queryByTestId("photo-menu-dialog");
    const alone = viewer.queryByRole("button", { name: "Delete for everyone" });
    expect(more && menu ? labels(within(menu)) : alone ? ["Delete for everyone"] : []).toEqual(rows);
  });
});

describe("holding a photo", () => {
  const preview = () => screen.queryByTestId("hold-preview");
  const options = () =>
    within(screen.getByTestId("hold-preview"))
      .getAllByRole("button")
      .map((row) => row.props.accessibilityLabel)
      .filter((label) => label !== "Dismiss");
  const option = (name: string) => within(screen.getByTestId("hold-preview")).getByRole("button", { name });
  const gone = () => waitFor(() => expect(preview()).not.toBeOnTheScreen());
  const holdFirst = async (seed: DetailSeed = {}) => {
    const client = await renderScreen({
      participants: [organizer, participant, viewer],
      photos: [buildPhoto({ id: "theirs", addedById: "user-2" })],
      ...seed,
    });
    const user = userEvent.setup();
    await user.longPress(await screen.findByLabelText(/^Photo 1/));
    return { user, client };
  };

  test.each([
    { people: "is missing", label: "Photo 1" },
    { people: "is there without them", label: "Photo by Someone" },
  ])("is called $label when the people list $people", async ({ people, label }) => {
    const client = await renderScreen({
      photos: [buildPhoto({ addedById: "user-9" })],
      peopleMissing: people === "is missing",
    });
    const user = userEvent.setup();
    if (people !== "is missing")
      await waitFor(() => expect(client.getQueryData(eventsKeys.participants("event-1"))).toBeDefined());
    await user.longPress(await screen.findByLabelText("Photo 1"));
    expect(within(screen.getByTestId("hold-preview")).getByLabelText(label)).toBeOnTheScreen();
  });

  test("lifts with one knock and renders no tile, neither then nor when it closes", async () => {
    const photos = Array.from({ length: 9 }, (_, index) => buildPhoto({ id: `photo-${index}` }));
    await renderScreen({ event: openEvent({ photoCount: 9 }), photos });
    const tile = await screen.findByLabelText("Photo 9, by You");
    mockTileRenders.length = 0;
    mockLift.mockClear();
    const user = userEvent.setup();
    await user.longPress(tile);
    expect(preview()).toBeOnTheScreen();
    expect(mockLift).toHaveBeenCalledTimes(1);
    await user.press(option("Dismiss"));
    await gone();
    expect(mockTileRenders).toEqual([]);
  });

  test("shows the grid's picture at once and doesn't load the original", async () => {
    await holdFirst();
    await waitFor(() => expect(screen.getByTestId("hold-preview-thumbnail")).toBeOnTheScreen());
    const drawn = JSON.stringify(
      within(screen.getByTestId("hold-preview")).getByTestId("hold-preview-thumbnail").props,
    );
    expect(drawn).toContain("photo:theirs:thumbnail");
    expect(drawn).not.toContain("photo:theirs:original");
    expect(mockDownloadFile).not.toHaveBeenCalled();
  });

  /** A finger on a tile, as the system reports it. */
  const finger = (pageY: number) => ({
    nativeEvent: { pageX: 0, pageY, touches: [], changedTouches: [], timestamp: Date.now() },
    persist: () => undefined,
    currentTarget: { measure: (then: (...box: number[]) => void) => then(0, 0, 100, 100, 0, 0) },
  });
  test.each([
    { moves: 0, opens: true },
    { moves: 30, opens: false },
  ])("a finger that moves $moves points while it waits: preview $opens", async ({ moves, opens }) => {
    await renderScreen({ photos: [buildPhoto()] });
    const tile = await screen.findByLabelText(/^Photo 1/);
    await fireEvent(tile, "responderGrant", finger(0));
    await fireEvent(tile, "responderMove", finger(moves));
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    await fireEvent(tile, "responderRelease", finger(moves));
    if (opens) expect(preview()).toBeOnTheScreen();
    else expect(preview()).not.toBeOnTheScreen();
  });

  test("the page under it doesn't scroll until it is closed", async () => {
    const { user } = await holdFirst();
    const page = () => screen.getByTestId("event-gallery", { includeHiddenElements: true });
    expect(page()).toHaveProp("scrollEnabled", false);
    await user.press(option("Dismiss"));
    await gone();
    expect(page()).toHaveProp("scrollEnabled", true);
  });

  test("a photo that is still uploading has none", async () => {
    mockCreateUploadUrls.mockImplementation(mintSlotPerFile());
    mockUploadAsync.mockReturnValue(deferred<unknown>().promise);
    pickPhotos(1);
    await renderScreen({ photos: [] });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Add photos" }));
    await user.longPress(await screen.findByLabelText("Photo 1, uploading"));
    expect(preview()).not.toBeOnTheScreen();
  });

  test.each([
    { who: "an organizer", me: "user-1", deletes: ["Delete Grace Hopper’s photo"] },
    { who: "a viewer", me: "user-3", deletes: [] },
  ])("a photo with a report waiting offers $who the same as any other", async ({ me, deletes }) => {
    mockUser = { id: me };
    if (me === "user-1") mockReports = [{ id: "report-1", photoId: "theirs", status: "OPEN", queue: "ORGANIZERS" }];
    await holdFirst();
    if (me === "user-1")
      expect(screen.getByLabelText(/1 report to check/, { includeHiddenElements: true })).toBeOnTheScreen();
    expect(options()).toEqual([
      "Save to your phone",
      "Share",
      "Select",
      "Report this photo",
      "Block Grace",
      ...deletes,
    ]);
  });

  test("letting go keeps it open, and over an option chooses nothing", async () => {
    await holdFirst();
    // The end of a touch that began on the photo's tile.
    await fireEvent(option("Select"), "responderRelease", finger(0));
    await fireEvent(option("Delete Grace Hopper’s photo"), "responderRelease", finger(0));
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(preview()).toBeOnTheScreen();
    expect(screen.queryByText(SELECTING, { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Delete it" })).not.toBeOnTheScreen();
  });

  test("Select starts selecting with that photo, and then a hold selects as a tap does", async () => {
    await renderScreen({
      event: openEvent({ photoCount: 2 }),
      photos: [buildPhoto({ id: "b" }), buildPhoto({ id: "a" })],
    });
    const user = userEvent.setup();
    await holdAndSelect(user, await screen.findByLabelText("Photo 2, by You"));
    expect(screen.getByLabelText("Photo 2, by You")).toBeSelected();
    expect(screen.getByText("1 selected")).toBeOnTheScreen();

    await user.longPress(screen.getByLabelText("Photo 1, by You"));
    expect(preview()).not.toBeOnTheScreen();
    expect(screen.getByText("2 selected")).toBeOnTheScreen();
  });

  test("Delete asks first, over the page", async () => {
    const { user } = await holdFirst();
    await user.press(option("Delete Grace Hopper’s photo"));
    expect(await screen.findByRole("button", { name: "Delete it" })).toBeOnTheScreen();
    expect(preview()).not.toBeOnTheScreen();
    expect(mockRemovePhoto).not.toHaveBeenCalled();
    await user.press(screen.getByRole("button", { name: "Delete it" }));
    expect(mockRemovePhoto).toHaveBeenCalledWith(expect.objectContaining({ path: { photoId: "theirs" } }));
  });

  test("Report opens the report for that photo", async () => {
    const { user } = await holdFirst();
    await user.press(option("Report this photo"));
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith({
        pathname: "/events/[id]/report",
        params: { id: "event-1", photoId: "theirs", from: "grid" },
      }),
    );
  });

  test("Block asks first, over the page, and says when it is done", async () => {
    const { user } = await holdFirst();
    await user.press(option("Block Grace"));
    expect(await screen.findByRole("header", { name: "They won’t see your photos." })).toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: "Block Grace" }));
    expect(await screen.findByText("Grace Hopper is blocked")).toBeOnTheScreen();
  });

  /** Whether a touch goes through the preview, to the page under it. */
  const pageGetsTouches = () => {
    for (let view = preview(); view; view = view.parent) if (view.props.pointerEvents === "none") return true;
    return !preview();
  };
  /** Two taps before anything is drawn anew, and a third while the preview closes. */
  const tapFast = async (name: string) => {
    await pressTwice(option(name));
    expect(pageGetsTouches()).toBe(false);
    await fireEvent.press(option(name));
    await gone();
  };

  test("a double tap on Delete asks once, over the page, about that photo", async () => {
    await holdFirst();
    await tapFast("Delete Grace Hopper’s photo");
    expect(screen.getAllByRole("button", { name: "Delete it" })).toHaveLength(1);
    expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Delete it" }));
    expect(mockRemovePhoto).toHaveBeenCalledTimes(1);
    expect(mockRemovePhoto).toHaveBeenCalledWith(expect.objectContaining({ path: { photoId: "theirs" } }));
  });

  test("a double tap on Share shares once", async () => {
    await holdFirst();
    await tapFast("Share");
    await waitFor(() => expect(mockDownloadFile).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen();
  });

  test("a double tap on Report opens one report", async () => {
    await holdFirst();
    mockPush.mockClear();
    await tapFast("Report this photo");
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen();
  });

  test("a double tap on Block asks once, over the page", async () => {
    await holdFirst();
    await tapFast("Block Grace");
    expect(screen.getAllByRole("header", { name: "They won’t see your photos." })).toHaveLength(1);
    expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen();
  });

  test("after a tap outside, nothing under the closing preview gets a tap and no option runs", async () => {
    await holdFirst();
    await fireEvent.press(option("Dismiss"));
    expect(pageGetsTouches()).toBe(false);
    await fireEvent.press(option("Delete Grace Hopper’s photo"));
    await gone();
    expect(screen.queryByRole("button", { name: "Delete it" })).not.toBeOnTheScreen();
  });

  describe("the photo behind a delete question is the one it deletes", () => {
    const askAbout = (tile: ReturnType<typeof screen.getByLabelText>) =>
      fireEvent(tile, "accessibilityAction", { nativeEvent: { actionName: "delete" } });
    const showTwo = async () => {
      await renderScreen({
        event: openEvent({ photoCount: 2 }),
        photos: [buildPhoto({ id: "b" }), buildPhoto({ id: "a" })],
      });
      return { a: await screen.findByLabelText("Photo 1, by You"), b: screen.getByLabelText("Photo 2, by You") };
    };

    test("opening another photo ends the question", async () => {
      const { a, b } = await showTwo();
      await askAbout(b);
      expect(await screen.findByRole("button", { name: "Delete it" })).toBeOnTheScreen();
      await fireEvent.press(a);
      expect(screen.getByTestId("photo-page-a")).toBeOnTheScreen();
      expect(screen.queryByRole("button", { name: "Delete it" })).not.toBeOnTheScreen();
    });

    test("asking about another photo closes the open one", async () => {
      const { a, b } = await showTwo();
      await fireEvent.press(a);
      expect(screen.getByTestId("photo-viewer-dialog")).toBeOnTheScreen();
      await askAbout(b);
      expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen();
      await fireEvent.press(await screen.findByRole("button", { name: "Delete it" }));
      expect(mockRemovePhoto).toHaveBeenCalledWith(expect.objectContaining({ path: { photoId: "b" } }));
    });
  });

  test("options that don't fit fade at the bottom until the last one shows", async () => {
    await holdFirst();
    const more = () => screen.queryByTestId("hold-preview-more");
    expect(more()).not.toBeOnTheScreen();
    const list = screen.getByTestId("hold-preview-options");
    await fireEvent(list, "contentSizeChange", 300, 5000);
    expect(more()).toBeOnTheScreen();
    const scrollTo = (y: number) =>
      fireEvent.scroll(list, {
        nativeEvent: {
          contentOffset: { x: 0, y },
          contentSize: { width: 300, height: 5000 },
          layoutMeasurement: { width: 300, height: 500 },
        },
      });
    await scrollTo(4500);
    expect(more()).not.toBeOnTheScreen();
    await scrollTo(100);
    expect(more()).toBeOnTheScreen();
  });

  test("Save saves the photo", async () => {
    const { user } = await holdFirst();
    await user.press(option("Save to your phone"));
    await waitFor(() => expect(mockCreateAsset).toHaveBeenCalledTimes(1));
  });

  test("a tap on the photo opens it", async () => {
    const { user } = await holdFirst();
    await user.press(screen.getByRole("imagebutton", { name: "Photo by Grace Hopper" }));
    expect(screen.getByTestId("photo-viewer-dialog")).toBeOnTheScreen();
    await gone();
  });

  test("Android's Back closes it and stays on the page", async () => {
    const listeners: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    const add = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_, listener) => {
      listeners.push(listener);
      return { remove: () => undefined };
    });
    await holdFirst();
    let handled: boolean | null | undefined;
    await act(async () => {
      handled = listeners.at(-1)?.({} as never);
    });
    expect(handled).toBe(true);
    await gone();
    add.mockRestore();
  });

  describe("when something changes meanwhile", () => {
    const seed = {
      participants: [organizer, participant, viewer],
      photos: [buildPhoto({ id: "theirs", addedById: "user-2" })],
    };
    const change = async (client: QueryClient, event: Parameters<typeof openEvent>[0]) => {
      mockDetailResponses({ ...seed, event: openEvent({ photoCount: 1, ...event }) });
      await act(async () => {
        await client.invalidateQueries();
      });
    };
    const DELETE = "Delete Grace Hopper’s photo";

    test.each([
      ["no longer an organizer", { accessLevel: "PARTICIPANT" as const }],
      ["the event goes on hold", { accessLevel: "ORGANIZER" as const, status: "UNDER_REVIEW" as const }],
    ])("%s: the preview stays, without Delete", async (_case, event) => {
      const { client } = await holdFirst();
      expect(options()).toContain(DELETE);
      await change(client, event);
      await waitFor(() => expect(options()).not.toContain(DELETE));
      expect(options()).toEqual(["Save to your phone", "Share", "Select", "Report this photo", "Block Grace"]);
    });

    test("the event closes: the preview goes, and nothing can be done with the photo", async () => {
      const { client } = await holdFirst();
      await change(client, {
        accessLevel: "ORGANIZER",
        galleryState: "CLOSED",
        galleryClosesAt: fromNow(-DAY),
      });
      await gone();
      expect(screen.queryByTestId("photo-viewer-dialog")).not.toBeOnTheScreen();
    });

    test("removed from the event: the preview goes", async () => {
      const { client } = await holdFirst();
      const refusal = createApiError("Forbidden", { status: 403, code: "FORBIDDEN" });
      mockFindOne.mockRejectedValue(refusal);
      mockListPhotos.mockRejectedValue(refusal);
      mockGetParticipants.mockRejectedValue(refusal);
      await act(async () => {
        await client.invalidateQueries();
      });
      await gone();
    });

    test.each([
      ["no longer an organizer", { accessLevel: "PARTICIPANT" as const }, "Only organizers can do that."],
      [
        "the event goes on hold",
        { accessLevel: "ORGANIZER" as const, status: "UNDER_REVIEW" as const },
        "This event is on hold. That can't be done while Everglow reviews it.",
      ],
    ])("%s while Delete asks: it deletes nothing, and says why", async (_case, event, why) => {
      const { client } = await holdFirst();
      await fireEvent.press(option(DELETE));
      await screen.findByRole("button", { name: "Delete it" });
      await change(client, event);
      const offered = () =>
        screen
          .getByLabelText(/^Photo 1/, { includeHiddenElements: true })
          .props.accessibilityActions.map(({ label }: { label: string }) => label);
      await waitFor(() => expect(offered()).not.toContain(DELETE));
      await fireEvent.press(screen.getByRole("button", { name: "Delete it" }));
      expect(await screen.findByText(why)).toBeOnTheScreen();
      expect(mockRemovePhoto).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Delete it" })).not.toBeOnTheScreen();
    });
  });

  test("goes with the photo when someone deletes it meanwhile", async () => {
    const { client } = await holdFirst();
    mockDetailResponses({ participants: [organizer, participant, viewer], photos: [] });
    await act(async () => {
      await client.invalidateQueries();
    });
    await gone();
  });

  test("stays closed when a photo that left the page comes back", async () => {
    const { client } = await holdFirst();
    const photos = [buildPhoto({ id: "theirs", addedById: "user-2" })];
    const read = async (now: typeof photos) => {
      mockDetailResponses({ participants: [organizer, participant, viewer], photos: now });
      await act(async () => {
        await client.invalidateQueries();
      });
    };
    await read([]);
    await gone();
    await read(photos);
    expect(await screen.findByLabelText(/^Photo 1/)).toBeOnTheScreen();
    expect(preview()).not.toBeOnTheScreen();
  });

  describe("when another screen comes in front", () => {
    const cover = async (client: QueryClient) => {
      mockUploadsFocused = false;
      await screen.rerender(
        <QueryClientProvider client={client}>
          <EventDetailScreen />
        </QueryClientProvider>,
      );
    };

    test("it goes, and leaves Android's Back to that screen", async () => {
      const backs = new Set<unknown>();
      const add = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_, listener) => {
        backs.add(listener);
        return { remove: () => void backs.delete(listener) };
      });
      const { client } = await holdFirst();
      expect(backs.size).toBe(1);
      await cover(client);
      expect(preview()).not.toBeOnTheScreen();
      expect(backs.size).toBe(0);
      add.mockRestore();
    });

    test("an option chosen just before doesn't run", async () => {
      const { client } = await holdFirst();
      await fireEvent.press(option("Report this photo"));
      await cover(client);
      await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
      expect(mockPush).not.toHaveBeenCalled();
    });
  });
});

describe("chapter 09 gallery", () => {
  const mixed = [buildPhoto({ id: "mine", addedById: "user-2" }), buildPhoto({ id: "theirs", addedById: "user-1" })];
  const mixedWithUrls = mixed.map((photo) => ({ ...photo, url: `https://cdn.example.com/${photo.id}.jpg` }));
  const threeWithUrls = ["c", "b", "a"].map((id) => buildPhoto({ id, url: `https://cdn.example.com/${id}.jpg` }));
  const selectMixed = async () => {
    const user = userEvent.setup();
    await holdAndSelect(user, await screen.findByLabelText("Photo 2, by You"));
    await user.press(screen.getByLabelText("Photo 1, by Ada"));
    return user;
  };

  test.each([
    { who: "an organizer", me: "user-1", canDelete: 2 },
    { who: "a participant", me: "user-2", canDelete: 1 },
    { who: "a viewer", me: "user-3", canDelete: 0 },
    { who: "an organizer", me: "user-1", canDelete: 0, event: { status: "UNDER_REVIEW" as const } },
  ])("$who ($me) starts selecting with Select, and can delete $canDelete of two", async ({ me, canDelete, event }) => {
    mockUser = { id: me };
    await renderScreen({ event: openEvent(event), photos: mixed, participants: [organizer, participant, viewer] });
    const user = userEvent.setup();
    const select = await screen.findByRole("button", { name: "Select" });
    // An icon: only screen readers get the word.
    expect(screen.queryByText("Select")).not.toBeOnTheScreen();
    await user.press(select);

    expect(screen.getByText("Select photos")).toBeOnTheScreen();
    // Gone, but its place is kept: the photos must not move under the finger.
    expect(screen.queryByRole("button", { name: "Select" })).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Select", includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Save 0" })).toBeDisabled();
    // A tap selects now, instead of opening the photo.
    await user.press(screen.getByLabelText(/^Photo 1/));
    await user.press(screen.getByLabelText(/^Photo 2/));
    expect(screen.queryByTestId("photo-viewer-photo")).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Save 2" })).toBeEnabled();
    expect(screen.getByRole("button", { name: `Delete ${canDelete}` })).toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Select" })).toBeOnTheScreen();
  });

  test.each([
    { state: "without photos", event: {}, photos: [] },
    {
      state: "before it opens",
      event: { galleryOpensAt: fromNow(DAY), galleryState: "UPCOMING" as const },
      photos: [],
    },
    { state: "suspended", event: { status: "SUSPENDED" as const }, photos: mixed },
    { state: "closed", event: { galleryState: "CLOSED" as const, galleryClosesAt: fromNow(-DAY) }, photos: mixed },
  ])("an event $state has no Select", async ({ event, photos }) => {
    await renderScreen({ event: openEvent(event), photos });
    expect(await screen.findByRole("button", { name: "Event menu" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Select" })).not.toBeOnTheScreen();
  });

  test("participant selection takes both frames but deletion only targets their own", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ photos: mixed, participants: [organizer, participant] });
    const user = await selectMixed();
    expect(screen.getByText("2 selected")).toBeOnTheScreen();
    // One line for the three: without a limit, large text pushes the count off it.
    for (const words of ["Cancel", "2 selected", "All"]) {
      expect(screen.getByText(words)).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
    }
    expect(screen.getByLabelText("Photo 2, by You")).toBeSelected();
    await user.press(screen.getByRole("button", { name: "Delete 1" }));
    expect(screen.getByText("Delete this photo for everyone?")).toBeOnTheScreen();
    expect(screen.getByText(/You can only delete your own\. The other one stays\.$/)).toBeOnTheScreen();
    await user.press(screen.getByRole("button", { name: "Delete it" }));
    await waitFor(() => expect(mockRemovePhoto).toHaveBeenCalledTimes(1));
    expect(mockRemovePhoto).toHaveBeenCalledWith(expect.objectContaining({ path: { photoId: "mine" } }));
    expect(await screen.findByText("1 selected")).toBeOnTheScreen();
  });

  test("deleting one more photo during a selection says nothing about the selected ones", async () => {
    // With switch control: a screen reader gets only Select while selecting.
    jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(false);
    await renderScreen({ photos: threeWithUrls, participants: [organizer, participant] });
    const user = userEvent.setup();
    await holdAndSelect(user, await screen.findByLabelText(/^Photo 3/));
    await user.press(screen.getByLabelText(/^Photo 2/));
    expect(screen.getByText("2 selected")).toBeOnTheScreen();
    await fireEvent(screen.getByLabelText(/^Photo 1/), "accessibilityAction", {
      nativeEvent: { actionName: "delete" },
    });
    expect(await screen.findByText("Delete this photo for everyone?")).toBeOnTheScreen();
    expect(screen.queryByText(/You can only delete your own/)).toBeNull();
  });

  test("photos go at the tap, and only a refused one comes back, selected", async () => {
    const photos = ["c", "b", "a"].map((id) => buildPhoto({ id, addedById: "user-1" }));
    await renderScreen({ event: openEvent({ photoCount: 3 }), photos, participants: [organizer] });
    const user = userEvent.setup();
    await holdAndSelect(user, await screen.findByLabelText("Photo 3, by You"));
    await user.press(screen.getByLabelText("Photo 2, by You"));
    const refusal = deferred<unknown>();
    mockRemovePhoto.mockImplementation(({ path }: { path: { photoId: string } }) =>
      path.photoId === "b" ? refusal.promise : Promise.resolve({}),
    );
    await user.press(screen.getByRole("button", { name: "Delete 2" }));
    await user.press(screen.getByRole("button", { name: "Delete them" }));

    // Nothing has answered for "b" yet: both are gone, the question is closed and marking has ended.
    await waitFor(() => expect(screen.getAllByTestId("photo-tile-photo")).toHaveLength(1));
    expect(screen.queryByText(SELECTING)).not.toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 1, by You")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Delete them" })).not.toBeOnTheScreen();
    expect(screen.queryByText(/deleted/)).not.toBeOnTheScreen();

    mockListPhotos.mockResolvedValue({ data: { data: { items: photos.slice(1), nextCursor: null } } });
    mockFindOne.mockResolvedValue({ data: { data: openEvent({ photoCount: 2, accessLevel: "ORGANIZER" }) } });
    await act(async () => refusal.reject(createApiError("Refused", { status: 403 })));
    expect(await screen.findByText("One photo couldn’t be deleted. Try again.")).toBeOnTheScreen();
    expect(await screen.findByLabelText("Photo 2, by You")).toBeSelected();
    expect(screen.getByLabelText("Photo 1, by You")).not.toBeSelected();
    expect(screen.getByText("1 selected")).toBeOnTheScreen();
  });

  test("a photo deleted without an answer comes back, and the message says it may be gone", async () => {
    await renderScreen({ photos: mixed, participants: [organizer, participant] });
    const user = userEvent.setup();
    await holdAndSelect(user, await screen.findByLabelText("Photo 1, by You"));
    mockRemovePhoto.mockRejectedValueOnce(toApiError({ request: {} }));
    await user.press(screen.getByRole("button", { name: "Delete 1" }));
    await user.press(screen.getByRole("button", { name: "Delete it" }));

    expect(
      await screen.findByText("We couldn’t confirm the photo was deleted. Check your connection."),
    ).toBeOnTheScreen();
  });

  describe("leaving the page while a photo is being deleted", () => {
    /** `client` for another client than the test one; `onLeaving` runs just before the page closes. */
    const leaveWhileDeleting = async ({ client, onLeaving }: { client?: QueryClient; onLeaving?: () => void } = {}) => {
      const answer = deferred<unknown>();
      mockRemovePhoto.mockReturnValue(answer.promise);
      await renderScreen({ photos: mixed, participants: [organizer, participant], client });
      const user = userEvent.setup();
      await holdAndSelect(user, await screen.findByLabelText("Photo 1, by You"));
      await user.press(screen.getByRole("button", { name: "Delete 1" }));
      await user.press(screen.getByRole("button", { name: "Delete it" }));
      await waitFor(() => expect(mockRemovePhoto).toHaveBeenCalledTimes(1));
      onLeaving?.();
      await screen.unmount();
      return answer;
    };

    test("says so in the page's own notice the next time it opens when it is refused", async () => {
      const answer = await leaveWhileDeleting();

      await act(async () => answer.reject(createApiError("Refused", { status: 403 })));
      expect(Alert.alert).not.toHaveBeenCalled();

      const openAgain = () =>
        render(
          <QueryClientProvider client={clients.at(-1)!}>
            <EventDetailScreen />
          </QueryClientProvider>,
        );
      await openAgain();
      expect(await screen.findByText("One photo couldn’t be deleted. Try again.")).toBeOnTheScreen();
      await screen.unmount();
      // Once: opening it after that says nothing.
      await openAgain();
      expect(await screen.findByLabelText("Photo 1, by You")).toBeOnTheScreen();
      expect(screen.queryByText("One photo couldn’t be deleted. Try again.")).not.toBeOnTheScreen();
      expect(Alert.alert).not.toHaveBeenCalled();
    });

    test("says the next time that it may be gone when there was no answer", async () => {
      const answer = await leaveWhileDeleting();

      await act(async () => answer.reject(toApiError({ request: {} })));
      await render(
        <QueryClientProvider client={clients.at(-1)!}>
          <EventDetailScreen />
        </QueryClientProvider>,
      );

      expect(
        await screen.findByText("We couldn’t confirm the photo was deleted. Check your connection."),
      ).toBeOnTheScreen();
    });

    test("still says so when the page opens again long after, with the app's own client", async () => {
      // The app's client lets go of what nothing shows after five minutes.
      const answer = await leaveWhileDeleting({ client: makeQueryClient(), onLeaving: () => jest.useFakeTimers() });

      try {
        await act(async () => answer.reject(createApiError("Refused", { status: 403 })));
        await act(async () => jest.advanceTimersByTime(6 * 60_000));
      } finally {
        jest.useRealTimers();
      }

      await render(
        <QueryClientProvider client={clients.at(-1)!}>
          <EventDetailScreen />
        </QueryClientProvider>,
      );
      expect(await screen.findByText("One photo couldn’t be deleted. Try again.")).toBeOnTheScreen();
    });

    test("says nothing when it is deleted", async () => {
      const answer = await leaveWhileDeleting();

      await act(async () => answer.resolve({}));

      expect(Alert.alert).not.toHaveBeenCalled();
    });

    test("says nothing after signing out", async () => {
      const answer = await leaveWhileDeleting();

      await act(async () => runAccountCleared("signedOut"));
      await act(async () => answer.reject(createApiError("Signed out", { status: 401 })));

      expect(Alert.alert).not.toHaveBeenCalled();
    });
  });

  describe("deleting photos one after the other", () => {
    const FAILED = "One photo couldn’t be deleted. Try again.";
    const photos = ["third", "second", "first"].map((id) => buildPhoto({ id, addedById: "user-1" }));
    const deletePhoto = async (user: ReturnType<typeof userEvent.setup>, label: string) => {
      await user.press(await screen.findByLabelText(label));
      await user.press(screen.getByRole("button", { name: "Delete for everyone" }));
      await user.press(await screen.findByRole("button", { name: "Delete it" }));
    };

    test("a photo that couldn't be deleted is still told when the next one goes through", async () => {
      await renderScreen({ photos, participants: [organizer] });
      const answers = [deferred<object>(), deferred<object>()];
      for (const { promise } of answers) mockRemovePhoto.mockReturnValueOnce(promise);
      const user = userEvent.setup();
      await deletePhoto(user, "Photo 3, by You");
      await deletePhoto(user, "Photo 2, by You");
      await waitFor(() => expect(mockRemovePhoto).toHaveBeenCalledTimes(2));

      await act(async () => answers[0]!.reject(createApiError("Down", { status: 500 })));
      expect(await screen.findByText(FAILED)).toBeOnTheScreen();
      await act(async () => answers[1]!.resolve({}));
      await waitFor(() =>
        expect(clients.at(-1)!.getQueryData(eventsKeys.deletingPhotos("event-1"))).toEqual({ photos: [], counted: [] }),
      );
      expect(screen.getByText(FAILED)).toBeOnTheScreen();
    });

    test("a double tap on Delete asks once, and the next photo can go right after", async () => {
      mockRemovePhoto.mockReturnValue(new Promise(() => {}));
      await renderScreen({ photos, participants: [organizer] });
      const user = userEvent.setup();
      await user.press(await screen.findByLabelText("Photo 3, by You"));
      await user.press(screen.getByRole("button", { name: "Delete for everyone" }));
      await pressTwice(await screen.findByRole("button", { name: "Delete it" }));
      await waitFor(() => expect(mockRemovePhoto).toHaveBeenCalled());
      expect(mockRemovePhoto).toHaveBeenCalledTimes(1);

      await deletePhoto(user, "Photo 2, by You");
      await waitFor(() => expect(mockRemovePhoto).toHaveBeenCalledTimes(2));
    });
  });

  test("organizer partial deletion keeps failed frames selected for retry", async () => {
    await renderScreen({ photos: mixed, participants: [organizer, participant] });
    const user = userEvent.setup();
    await holdAndSelect(user, await screen.findByLabelText("Photo 2, by Grace"));
    await user.press(screen.getByLabelText("Photo 1, by You"));
    mockRemovePhoto.mockRejectedValueOnce(createApiError("Refused", { status: 403 }));
    await user.press(screen.getByRole("button", { name: "Delete 2" }));
    await user.press(screen.getByRole("button", { name: "Delete them" }));
    expect(await screen.findByText("One photo couldn’t be deleted. Try again.")).toBeOnTheScreen();
    expect(screen.getByText("1 selected")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Delete 1" })).toBeEnabled();
  });

  test("save-all excludes own uploads by default and retries only failed files", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ photos: mixedWithUrls, participants: [organizer, participant] });
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: "Save all photos to your phone" }));
    expect(await screen.findByRole("checkbox", { name: "Include 1 you added" })).not.toBeChecked();
    expect(screen.getByText("Save this photo?")).toBeOnTheScreen();
    await user.press(screen.getByRole("checkbox", { name: "Include 1 you added" }));
    mockCreateAsset.mockRejectedValueOnce(new Error("full"));
    const nativeDismiss = nativeDismissOf("save-event-dialog");
    await user.press(screen.getByRole("button", { name: "Save 2" }));
    await act(async () => nativeDismiss());
    await user.press(await screen.findByRole("button", { name: "Retry 1 unsaved" }));
    expect(await screen.findByText("Saved to your phone.")).toBeOnTheScreen();
    expect(mockCreateAsset).toHaveBeenCalledTimes(3);
    // Fresh links download as listed, and the retry downloads only the frame that didn't save.
    expect(mockDownloadFile.mock.calls.map(([url]) => url)).toEqual([
      "https://cdn.example.com/mine.jpg",
      "https://cdn.example.com/theirs.jpg",
      "https://cdn.example.com/mine.jpg",
    ]);
    expect(mockFindPhoto).not.toHaveBeenCalled();
    expect(mockRequestMediaPermission).toHaveBeenCalledWith(true, ["photo"]);
    expect(screen.queryByRole("button", { name: /unsaved/ })).not.toBeOnTheScreen();
  });

  test("saving one frame from the viewer keeps what Save all didn't save, and never saves a frame twice", async () => {
    await renderScreen({ photos: threeWithUrls });
    mockCreateAsset
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("full"))
      .mockRejectedValueOnce(new Error("full"));
    const user = userEvent.setup();
    await saveAll(user);
    expect(await screen.findByText("1 of 3 saved. The rest didn’t save; try again.")).toBeOnTheScreen();

    // Saved on its own: it leaves the list, and the other frame stays unsaved.
    mockDownloadFile.mockClear();
    await user.press(screen.getByLabelText("Photo 2, by You"));
    await user.press(screen.getByRole("button", { name: "Save to your phone" }));
    expect(await screen.findByText("Saved to your phone.")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Retry 1 unsaved" })).toBeOnTheScreen();
    expect(mockDownloadFile.mock.calls.map(([url]) => url)).toEqual(["https://cdn.example.com/b.jpg"]);

    mockDownloadFile.mockClear();
    await user.press(screen.getByRole("button", { name: "Retry 1 unsaved" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /unsaved/ })).not.toBeOnTheScreen());
    expect(mockDownloadFile.mock.calls.map(([url]) => url)).toEqual(["https://cdn.example.com/a.jpg"]);
  });

  test("a frame deleted since the roll loaded leaves the unsaved list instead of failing forever", async () => {
    await renderScreen({ photos: threeWithUrls });
    // Its object is gone, and the API no longer finds it.
    mockDownloadFile.mockImplementation(async (url: string, destination: { uri: string }) => {
      if (url.endsWith("/b.jpg")) throw new Error("UnableToDownload: response has status 403");
      return { uri: destination.uri, delete: mockDeleteDownload };
    });
    mockFindPhoto.mockRejectedValue(createApiError("Photo not found", { status: 404 }));
    mockCreateAsset.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("full"));
    const user = userEvent.setup();
    await saveAll(user);

    expect(await screen.findByText("1 of 2 saved. The rest didn’t save; try again.")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Retry 1 unsaved" })).toBeOnTheScreen();
    expect(screen.queryByLabelText("Photo 2, by You")).not.toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 3, by You")).toBeOnTheScreen();
    expect(screen.getByLabelText("Photo 1, by You")).toBeOnTheScreen();
  });

  test("Retry N unsaved can be let go", async () => {
    await renderScreen({ photos: [buildPhoto({ id: "photo-2" }), buildPhoto()] });
    mockCreateAsset.mockRejectedValueOnce(new Error("full"));
    const user = userEvent.setup();
    await saveAll(user);
    await user.press(await screen.findByRole("button", { name: "Dismiss unsaved photos" }));
    expect(screen.queryByRole("button", { name: "Retry 1 unsaved" })).not.toBeOnTheScreen();

    // Nothing is remembered: Save all starts over.
    mockDownloadFile.mockClear();
    await saveAll(user);
    expect(await screen.findByText("2 photos saved to your phone.")).toBeOnTheScreen();
    expect(mockDownloadFile).toHaveBeenCalledTimes(2);
  });

  test("denied library permission makes no download and leaves Save ready to ask again", async () => {
    await renderScreen({ photos: oneFrame });
    mockRequestMediaPermission.mockResolvedValue({ status: "denied", granted: false });
    const user = userEvent.setup();
    await user.press(await screen.findByLabelText("Photo 1, by You"));
    await user.press(screen.getByRole("button", { name: "Save to your phone" }));
    await waitFor(() =>
      expect(Alert.alert).toHaveBeenCalledWith(
        "No access to Photos",
        "Allow photo access in Settings to save photos.",
        expect.any(Array),
      ),
    );
    expect(mockDownloadFile).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /unsaved/ })).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Save to your phone" })).toBeEnabled();
  });

  test("tapping the strip swaps frames and updates attribution without downloading", async () => {
    await renderScreen({ photos: mixed, participants: [organizer, participant] });
    const user = userEvent.setup();
    await user.press(await screen.findByLabelText("Photo 2, by Grace"));
    expect(screen.getByText("Grace Hopper")).toBeOnTheScreen();
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:mine:display");
    await user.press(
      within(screen.getByTestId("viewer-thumbnails")).getByRole("imagebutton", { name: "Photo 1, by You" }),
    );
    expect(screen.getByText("Ada Lovelace")).toBeOnTheScreen();
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:theirs:display");
    expect(screen.getAllByTestId("photo-viewer-photo")).toHaveLength(1);
    expect(mockDownloadFile).not.toHaveBeenCalled();
  });

  test("swiping moves attribution and the strip with the frame, with its neighbour's original preloaded", async () => {
    await renderScreen({ photos: mixed, participants: [organizer, participant] });
    const user = userEvent.setup();
    await user.press(await screen.findByLabelText("Photo 2, by Grace"));
    const stride = Dimensions.get("window").width + PAGE_GAP;
    expect(screen.getByText("Grace Hopper")).toBeOnTheScreen();
    expect(screen.getAllByTestId("photo-viewer-photo")).toHaveLength(1);
    expect(screen.getByTestId("photo-original-theirs", { includeHiddenElements: true }).props.source[0].cacheKey).toBe(
      "photo:theirs:display",
    );
    const swipe = async (translationX: number, velocityX: number) =>
      act(async () => {
        fireGestureHandler(getByGestureTestId("photo-viewer-pan"), [
          { state: State.BEGAN, translationX: 0, translationY: 0 },
          { state: State.ACTIVE, translationX: Math.sign(translationX) * 10, translationY: 0 },
          { translationX, translationY: 0 },
          { state: State.END, translationX, translationY: 0, velocityX, velocityY: 0 },
        ]);
      });

    await swipe(-stride * 0.6, -200);
    await waitFor(() => expect(screen.getByText("Ada Lovelace")).toBeOnTheScreen());
    expect(
      within(screen.getByTestId("viewer-thumbnails")).getByRole("imagebutton", { name: "Photo 1, by You" }),
    ).toBeSelected();
    expect(screen.getAllByTestId("photo-viewer-photo")).toHaveLength(1);
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:theirs:display");

    await swipe(stride * 0.15, 1500);
    await waitFor(() => expect(screen.getByText("Grace Hopper")).toBeOnTheScreen());
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:mine:display");
    expect(mockDownloadFile).not.toHaveBeenCalled();
  });

  test("suspension closes an open viewer and cancels a download before it reaches Photos", async () => {
    const client = await renderScreen({ photos: oneFrame });
    const download = deferred<{ uri: string; delete: typeof mockDeleteDownload }>();
    mockDownloadFile.mockReturnValueOnce(download.promise);
    const user = userEvent.setup();
    await user.press(await screen.findByLabelText("Photo 1, by You"));
    await user.press(screen.getByRole("button", { name: "Save to your phone" }));
    await waitFor(() => expect(mockDownloadFile).toHaveBeenCalledTimes(1));
    await act(async () => client.setQueryData(eventsKeys.detail("event-1"), openEvent({ status: "SUSPENDED" })));
    await waitFor(() => expect(screen.queryByTestId("photo-viewer-photo")).not.toBeOnTheScreen());
    await act(async () => download.resolve({ uri: "file://temporary.jpg", delete: mockDeleteDownload }));
    expect(mockCreateAsset).not.toHaveBeenCalled();
    expect(mockDeleteDownload).toHaveBeenCalledTimes(1);
  });

  test("multi-photo sharing passes local files and keeps them until the next share", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ photos: mixed, participants: [organizer, participant] });
    const user = await selectMixed();
    await user.press(screen.getByRole("button", { name: "Share" }));
    await waitFor(() => expect(mockSharePhotos).toHaveBeenCalledTimes(1));
    // It cleared what the share of an earlier test kept.
    mockDeleteDownload.mockClear();
    const [{ urls }] = mockSharePhotos.mock.calls[0];
    expect(urls).toEqual([
      expect.stringMatching(/^file:\/\/cache\/everglow-share-mine-\d+\.jpg$/),
      expect.stringMatching(/^file:\/\/cache\/everglow-share-theirs-\d+\.jpg$/),
    ]);
    expect(mockSharePhotos).toHaveBeenCalledWith(expect.objectContaining({ failOnCancel: false }));
    expect(mockRequestMediaPermission).not.toHaveBeenCalled();
    // Android's receiving app may still be reading them after the sheet closes.
    await waitFor(() => expect(screen.queryByText(SELECTING)).not.toBeOnTheScreen());
    expect(mockDeleteDownload).not.toHaveBeenCalled();

    // The next share clears them out first.
    await selectMixed();
    await user.press(screen.getByRole("button", { name: "Share" }));
    await waitFor(() => expect(mockSharePhotos).toHaveBeenCalledTimes(2));
    expect(mockDeleteDownload).toHaveBeenCalledTimes(2);
  });

  test("the screen stays on while photos are prepared, and not while the share sheet waits for a tap", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ photos: mixed, participants: [organizer, participant] });
    const user = await selectMixed();
    const download = deferred<{ uri: string; delete: typeof mockDeleteDownload }>();
    mockDownloadFile.mockReturnValueOnce(download.promise);
    const sheet = deferred<{ success: boolean }>();
    mockSharePhotos.mockReturnValueOnce(sheet.promise);
    await user.press(screen.getByRole("button", { name: "Share" }));
    await waitFor(() => expect(mockAwake.size).toBe(1));
    await act(async () => download.resolve({ uri: "file://cache/first.jpg", delete: mockDeleteDownload }));
    await waitFor(() => expect(mockSharePhotos).toHaveBeenCalledTimes(1));
    expect(mockAwake.size).toBe(0);
    await act(async () => sheet.resolve({ success: true }));
  });

  test("the screen stays on while a photo saves, also when the save fails", async () => {
    await renderScreen({ photos: oneFrame });
    const download = deferred<never>();
    mockDownloadFile.mockReturnValueOnce(download.promise);
    const user = userEvent.setup();
    await user.press(await screen.findByLabelText("Photo 1, by You"));
    await user.press(screen.getByRole("button", { name: "Save to your phone" }));
    await waitFor(() => expect(mockAwake.size).toBe(1));
    await act(async () => download.reject(new Error("offline")));
    await waitFor(() => expect(mockAwake.size).toBe(0));
  });

  test("a stopped save says how many it saved, not that the rest went wrong", async () => {
    await renderScreen({ photos: threeWithUrls });
    const second = deferred<{ uri: string; delete: typeof mockDeleteDownload }>();
    mockDownloadFile
      .mockImplementationOnce(async (_url: string, destination: { uri: string }) => ({
        uri: destination.uri,
        delete: mockDeleteDownload,
      }))
      .mockReturnValueOnce(second.promise);
    const user = userEvent.setup();
    await saveAll(user);
    await waitFor(() => expect(mockDownloadFile).toHaveBeenCalledTimes(2));
    await user.press(screen.getByRole("button", { name: "Stop saving or sharing" }));
    await act(async () => second.reject(new Error("aborted")));

    expect(await screen.findByText("Stopped. 1 of 3 saved.")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Retry 2 unsaved" })).toBeOnTheScreen();
  });

  test("a long share shows how far it has got and can be stopped, opening no share sheet", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ photos: mixed, participants: [organizer, participant] });
    const user = await selectMixed();
    const second = deferred<{ uri: string; delete: typeof mockDeleteDownload }>();
    mockDownloadFile
      .mockImplementationOnce(async (_url: string, destination: { uri: string }) => ({
        uri: destination.uri,
        delete: mockDeleteDownload,
      }))
      .mockReturnValueOnce(second.promise);
    await user.press(screen.getByRole("button", { name: "Share" }));
    expect(await screen.findByText("Preparing 1 of 2")).toBeOnTheScreen();
    // An earlier share's leftovers were cleared as this one started.
    const deletedBefore = mockDeleteDownload.mock.calls.length;
    await user.press(screen.getByRole("button", { name: "Stop saving or sharing" }));
    await act(async () => second.resolve({ uri: "file://cache/second.jpg", delete: mockDeleteDownload }));
    expect(mockSharePhotos).not.toHaveBeenCalled();
    // Nothing was shared, so both downloads go at once.
    expect(mockDeleteDownload).toHaveBeenCalledTimes(deletedBefore + 2);
    expect(screen.getByRole("button", { name: "Share" })).toBeEnabled();
  });

  test("select all reads unloaded pages and a later page failure preserves the original selection", async () => {
    mockUser = { id: "user-2" };
    await renderScreen({ photos: mixed, participants: [organizer, participant] });
    const user = await selectMixed();
    mockListPhotos
      .mockResolvedValueOnce({ data: { data: { items: mixed, nextCursor: "later" } } })
      .mockRejectedValueOnce(new Error("offline"));
    // A short word, under 44 points wide without the space around it.
    expect(screen.getByRole("button", { name: "All" }).props.hitSlop).toEqual({ top: 3, bottom: 3, left: 8 });
    await user.press(screen.getByRole("button", { name: "All" }));
    expect(await screen.findByText("Couldn’t load the photos. Try again.")).toBeOnTheScreen();
    expect(screen.getByText("2 selected")).toBeOnTheScreen();
    mockListPhotos
      .mockResolvedValueOnce({ data: { data: { items: mixed, nextCursor: "later" } } })
      .mockResolvedValueOnce({ data: { data: { items: [buildPhoto({ id: "later" })], nextCursor: null } } });
    await user.press(screen.getByRole("button", { name: "All" }));
    expect(await screen.findByText("3 selected")).toBeOnTheScreen();
  });

  describe("selecting ends with the last photo done with", () => {
    const three = ["c", "b", "a"].map((id) => buildPhoto({ id, addedById: "user-1" }));
    const markAll = async () => {
      const user = userEvent.setup();
      await holdAndSelect(user, await screen.findByLabelText("Photo 3, by You"));
      await user.press(screen.getByLabelText("Photo 2, by You"));
      await user.press(screen.getByLabelText("Photo 1, by You"));
      expect(screen.getByText("3 selected")).toBeOnTheScreen();
      return user;
    };
    const expectMarkingOver = () => {
      expect(screen.queryByText(SELECTING)).not.toBeOnTheScreen();
      expect(screen.queryByRole("button", { name: /^Delete \d/ })).not.toBeOnTheScreen();
      expect(screen.getByRole("button", { name: "Add photos" })).toBeOnTheScreen();
    };

    test("deleting: at the tap, and the count and the storage used go down with the photos", async () => {
      const kept = buildPhoto({ id: "kept", addedById: "user-1" });
      await renderScreen({ photos: [...three, kept], participants: [organizer] });
      // From here on it answers as the API does: from what is left.
      let left = [...three, kept];
      const answers = deferred<void>();
      mockRemovePhoto.mockImplementation(async ({ path }: { path: { photoId: string } }) => {
        await answers.promise;
        left = left.filter((photo) => photo.id !== path.photoId);
        return {};
      });
      mockListPhotos.mockImplementation(async () => ({ data: { data: { items: left, nextCursor: null } } }));
      mockFindOne.mockImplementation(async () => ({
        data: {
          data: openEvent({
            accessLevel: "ORGANIZER",
            photoCount: left.length,
            usage: { members: 1, storageBytes: String(left.length * 10 * MB) },
          }),
        },
      }));
      await fireEvent(await screen.findByTestId("event-detail-refresh"), "refresh");
      expect(await screen.findByText(/40 MB/)).toBeOnTheScreen();
      expect(screen.getByLabelText("4 photos")).toBeOnTheScreen();

      const user = userEvent.setup();
      await holdAndSelect(user, screen.getByLabelText("Photo 4, by You"));
      await user.press(screen.getByLabelText("Photo 3, by You"));
      await user.press(screen.getByLabelText("Photo 2, by You"));
      await user.press(screen.getByRole("button", { name: "Delete 3" }));
      await user.press(screen.getByRole("button", { name: "Delete them" }));

      // No answer yet: the photos, their marks and their place in the count are gone.
      await waitFor(() => expect(screen.getAllByTestId("photo-tile-photo")).toHaveLength(1));
      expectMarkingOver();
      expect(screen.getByLabelText("1 photo")).toBeOnTheScreen();

      await act(async () => answers.resolve());
      expect(await screen.findByText("3 photos deleted.")).toBeOnTheScreen();
      expect(await screen.findByText(/10 MB/)).toBeOnTheScreen();
      expect(screen.getByLabelText("1 photo")).toBeOnTheScreen();
      expectMarkingOver();
    });

    test("saving: once all are in Photos", async () => {
      await renderScreen({ photos: three, participants: [organizer] });
      const user = await markAll();
      await user.press(screen.getByRole("button", { name: "Save 3" }));
      expect(await screen.findByText("3 photos saved to your phone.")).toBeOnTheScreen();
      expectMarkingOver();
    });

    test("saving: a photo that didn't save stays selected, to save again from there", async () => {
      await renderScreen({ photos: three, participants: [organizer] });
      const user = await markAll();
      mockCreateAsset.mockRejectedValueOnce(new Error("library write failed"));
      await user.press(screen.getByRole("button", { name: "Save 3" }));
      expect(await screen.findByText("2 of 3 saved. The rest didn’t save; try again.")).toBeOnTheScreen();
      expect(screen.getByText("1 selected")).toBeOnTheScreen();
      expect(screen.getByLabelText("Photo 3, by You")).toBeSelected();
      // The selection says which one, so nothing else does.
      expect(screen.queryByRole("button", { name: "Retry 1 unsaved" })).not.toBeOnTheScreen();

      await user.press(screen.getByRole("button", { name: "Save 1" }));
      expect(await screen.findByText("Saved to your phone.")).toBeOnTheScreen();
      expectMarkingOver();
      expect(mockCreateAsset).toHaveBeenCalledTimes(4);
    });

    test("saving: what didn't save can still be retried after Cancel", async () => {
      await renderScreen({ photos: three, participants: [organizer] });
      const user = await markAll();
      mockCreateAsset.mockRejectedValueOnce(new Error("library write failed"));
      await user.press(screen.getByRole("button", { name: "Save 3" }));
      await screen.findByText("1 selected");
      await user.press(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.getByRole("button", { name: "Retry 1 unsaved" })).toBeOnTheScreen();
    });

    test("saving without access to Photos keeps the whole selection", async () => {
      mockRequestMediaPermission.mockResolvedValue({ status: "denied", granted: false });
      await renderScreen({ photos: three, participants: [organizer] });
      const user = await markAll();
      await user.press(screen.getByRole("button", { name: "Save 3" }));
      await waitFor(() =>
        expect(Alert.alert).toHaveBeenCalledWith(
          "No access to Photos",
          "Allow photo access in Settings to save photos.",
          expect.any(Array),
        ),
      );
      expect(screen.getByText("3 selected")).toBeOnTheScreen();
    });

    test("sharing: once an app was picked, and not when the share sheet was closed", async () => {
      await renderScreen({ photos: three, participants: [organizer] });
      const user = await markAll();
      mockSharePhotos.mockResolvedValueOnce({ success: false, dismissedAction: true });
      await user.press(screen.getByRole("button", { name: "Share" }));
      await waitFor(() => expect(mockSharePhotos).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.getByRole("button", { name: "Share" })).toBeEnabled());
      expect(screen.getByText("3 selected")).toBeOnTheScreen();

      await user.press(screen.getByRole("button", { name: "Share" }));
      await waitFor(() => expect(mockSharePhotos).toHaveBeenCalledTimes(2));
      await waitFor(expectMarkingOver);
    });

    test("sharing leaves out photos deleted meanwhile, and says so", async () => {
      await renderScreen({ photos: threeWithUrls, participants: [organizer] });
      const user = await markAll();
      // Two objects are gone, and the API no longer finds them.
      mockDownloadFile.mockImplementation(async (url: string, destination: { uri: string }) => {
        if (!url.endsWith("/b.jpg")) throw new Error("UnableToDownload: response has status 403");
        return { uri: destination.uri, delete: mockDeleteDownload };
      });
      mockFindPhoto.mockRejectedValue(createApiError("Photo not found", { status: 404 }));
      await user.press(screen.getByRole("button", { name: "Share" }));

      await waitFor(() => expect(mockSharePhotos).toHaveBeenCalledTimes(1));
      expect(mockSharePhotos.mock.calls[0][0].urls).toHaveLength(1);
      expect(await screen.findByText("2 photos were deleted and left out.")).toBeOnTheScreen();
      await waitFor(expectMarkingOver);
    });

    test("a photo refused after the filter changed is not selected: it may not be on the page", async () => {
      const refusal = deferred<unknown>();
      mockRemovePhoto.mockReturnValue(refusal.promise);
      await renderScreen({ photos: mixed, participants: [organizer, { ...participant, photoCount: 1 }] });
      const user = userEvent.setup();
      await holdAndSelect(user, await screen.findByLabelText("Photo 1, by You"));
      await user.press(screen.getByRole("button", { name: "Delete 1" }));
      await user.press(screen.getByRole("button", { name: "Delete it" }));
      await user.press(screen.getByTestId("gallery-filter"));
      await user.press(await screen.findByRole("button", { name: /Added by/ }));
      await user.press(await screen.findByRole("checkbox", { name: /Filter by Grace Hopper/ }));
      await user.press(screen.getByRole("button", { name: "Done" }));
      await user.press(screen.getByRole("button", { name: "Apply" }));
      await screen.findByText("On");

      await act(async () => refusal.reject(createApiError("Refused", { status: 403 })));
      expect(await screen.findByText("One photo couldn’t be deleted. Try again.")).toBeOnTheScreen();
      expect(screen.queryByText(SELECTING)).not.toBeOnTheScreen();
    });
  });
});

test("an expired session stops an in-flight save before the library write", async () => {
  await renderScreen({ photos: oneFrame });
  const download = deferred<{ uri: string; delete: typeof mockDeleteDownload }>();
  mockDownloadFile.mockReturnValueOnce(download.promise);
  const user = userEvent.setup();
  await user.press(await screen.findByLabelText("Photo 1, by You"));
  await user.press(screen.getByRole("button", { name: "Save to your phone" }));
  await waitFor(() => expect(mockDownloadFile).toHaveBeenCalledTimes(1));
  await act(async () => runAccountCleared("sessionExpired"));
  await act(async () => download.resolve({ uri: "file://temporary.jpg", delete: mockDeleteDownload }));
  expect(mockCreateAsset).not.toHaveBeenCalled();
  expect(mockDeleteDownload).toHaveBeenCalledTimes(1);
});

test("a role changed meanwhile shows on the next refresh, before the people list answers", async () => {
  await renderScreen({ participants: [organizer], photos: oneFrame });
  expect(await screen.findByRole("button", { name: "Invite" })).toBeOnTheScreen();

  mockGetParticipants.mockReturnValue(new Promise(() => {}));
  mockFindOne.mockResolvedValue({ data: { data: openEvent({ accessLevel: "PARTICIPANT" }) } });
  await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Invite" })).not.toBeOnTheScreen());

  mockFindOne.mockResolvedValue({ data: { data: openEvent({ accessLevel: "ORGANIZER" }) } });
  await fireEvent(screen.getByTestId("event-detail-refresh"), "refresh");
  expect(await screen.findByRole("button", { name: "Invite" })).toBeOnTheScreen();
});

describe("an event opened before, on a phone that starts without a network", () => {
  const photos = ["third", "second", "first"].map((id) => buildPhoto({ id, addedById: "user-1" }));
  const HOUR = DAY / 24;
  const HALF_HOUR = HOUR / 2;
  /** The API answered an hour ago; since then the app was closed. */
  const openOffline = async (
    event = openEvent({ photoCount: 3 }),
    savedFor = "user-1",
    listClosesAt: string | null = null,
  ) => {
    savePhotoList(
      "event-1",
      { userId: savedFor, closesAt: listClosesAt },
      {
        pages: [{ items: photos, nextCursor: null, signedAt: Date.now() - HOUR }],
        pageParams: [undefined],
      },
    );
    onlineManager.setOnline(false);
    return renderScreen({ event, photos, answeredAt: Date.now() - HOUR });
  };
  const backOnline = () => act(async () => onlineManager.setOnline(true));

  let stopWatching = () => {};

  afterEach(async () => {
    stopWatching();
    await backOnline();
    mockSavedLists.clear();
  });

  test("shows its photos from the phone, then the API's list, without one that was deleted", async () => {
    await openOffline();
    expect(await screen.findAllByTestId("photo-tile-photo")).toHaveLength(3);
    expect(screen.queryByText("No connection")).not.toBeOnTheScreen();
    expect(mockListPhotos).not.toHaveBeenCalled();
    // By the key its picture is cached under: there is no link on the phone.
    expect(screen.getAllByTestId("photo-tile-photo")[0]!.props.source).toEqual([
      { uri: savedLink("third/thumbnail"), cacheKey: "photo:third:thumbnail" },
    ]);

    mockListPhotos.mockResolvedValue({ data: { data: { items: photos.slice(1), nextCursor: null } } });
    mockFindOne.mockResolvedValue({ data: { data: openEvent({ photoCount: 2 }) } });
    await backOnline();
    await waitFor(() => expect(screen.getAllByTestId("photo-tile-photo")).toHaveLength(2));
    expect(screen.queryByLabelText(/^Photo 3/)).not.toBeOnTheScreen();
  });

  test("shows them with a network too while the API doesn't answer or fails, and says it couldn't refresh", async () => {
    await openOffline();
    mockListPhotos.mockRejectedValue(createApiError("Server error", { status: 500 }));
    await backOnline();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeOnTheScreen();
    expect(screen.getAllByTestId("photo-tile-photo")).toHaveLength(3);
  });

  test("shows all of them when nothing answers although there is a network, and still says so at the end", async () => {
    const older = buildPhoto({ id: "older", addedById: "user-1" });
    const signedAt = Date.now() - HOUR;
    savePhotoList(
      "event-1",
      { userId: "user-1", closesAt: null },
      {
        pages: [
          { items: photos, nextCursor: "older", signedAt },
          { items: [older], nextCursor: null, signedAt },
        ],
        pageParams: [undefined, "older"],
      },
    );
    let fail!: (error: Error) => void;
    mockListPhotos.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    const noAnswer = createConnectionError(new Error("Network request failed"));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    stopWatching = watchCachedPhotos(client, "user-1");
    await renderScreen({ event: openEvent({ photoCount: 4, galleryClosesAt: null }), client });
    expect(await screen.findAllByTestId("photo-tile-photo")).toHaveLength(3);

    // The list reaches its end while the first request is still on its way.
    await act(async () => screen.getByTestId("event-gallery").props.onEndReached());
    mockListPhotos.mockRejectedValue(noAnswer);
    await act(async () => fail(noAnswer));

    await waitFor(() => expect(screen.getAllByTestId("photo-tile-photo")).toHaveLength(4));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeOnTheScreen();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t refresh the photos");
  });

  test("asks for no more pages behind a saved list that couldn't be refreshed, until Try again loads the new one", async () => {
    savePhotoList(
      "event-1",
      { userId: "user-1", closesAt: null },
      {
        pages: [{ items: photos, nextCursor: "older", signedAt: Date.now() - HOUR }],
        pageParams: [undefined],
      },
    );
    mockListPhotos.mockRejectedValueOnce(createApiError("Server error", { status: 500 }));
    // From then on the API answers, and one photo is gone.
    await renderScreen({ event: openEvent({ photoCount: 2 }), photos: photos.slice(1) });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t refresh the photos");

    await act(async () => screen.getByTestId("event-gallery").props.onEndReached());
    expect(mockListPhotos).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t refresh the photos");

    await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getAllByTestId("photo-tile-photo")).toHaveLength(2));
    expect(screen.queryByRole("alert")).not.toBeOnTheScreen();
  });

  test("takes them away when the API's first answer is a refusal", async () => {
    await openOffline();
    mockListPhotos.mockRejectedValue(refusalOf(403));
    await backOnline();
    await waitFor(() => expect(screen.queryByTestId("photo-tile-photo")).not.toBeOnTheScreen());
  });

  test.each([
    ["closed", openEvent({ galleryState: "CLOSED" }), "user-1"],
    ["passed its closing time since", openEvent({ photoCount: 3, galleryClosesAt: fromNow(-HALF_HOUR) }), "user-1"],
    ["was suspended", openEvent({ status: "SUSPENDED" }), "user-1"],
    ["was opened by another account", openEvent({ photoCount: 3 }), "user-2"],
  ])("shows none of an event that %s", async (_, event, savedFor) => {
    await openOffline(event, savedFor);
    await screen.findByText("Weekend meetup");
    expect(screen.queryByTestId("photo-tile-photo")).not.toBeOnTheScreen();
  });

  test("shows none once the closing time the list knows has passed, whatever Home says", async () => {
    await openOffline(openEvent({ photoCount: 3 }), "user-1", fromNow(-HALF_HOUR));
    expect(await screen.findByText("No connection")).toBeOnTheScreen();
    expect(screen.queryByTestId("photo-tile-photo")).not.toBeOnTheScreen();
  });

  test("without a list on the phone it says there is no connection", async () => {
    onlineManager.setOnline(false);
    await renderScreen({ photos });
    expect(await screen.findByText("No connection")).toBeOnTheScreen();
    expect(screen.queryByTestId("photo-tile-photo")).not.toBeOnTheScreen();
  });
});
