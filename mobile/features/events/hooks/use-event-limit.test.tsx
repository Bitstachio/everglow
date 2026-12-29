import { I18nProvider } from "@/providers/i18n-provider";
import { renderHook } from "@testing-library/react-native";
import { buildEvent } from "../testing/fixtures";
import type { Event, UserLimitsResponseDto } from "../types";
import { useEventLimit } from "./use-event-limit";

let mockEvents: Event[] | undefined = [];
let mockFetching = false;
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
jest.mock("../api/queries", () => ({ useEventsQuery: () => ({ data: mockEvents, isFetching: mockFetching }) }));

const party = buildEvent({
  id: "party",
  title: "Nadia turns 30",
  galleryState: "OPEN",
  galleryClosesAt: "2026-11-14T19:00:00.000Z",
});
const wedding = buildEvent({
  id: "wedding",
  title: "Sam & Jo",
  galleryState: "UPCOMING",
  galleryOpensAt: new Date(2026, 11, 5, 16).toISOString(),
  galleryClosesAt: new Date(2027, 0, 4, 16).toISOString(),
});
const joined = buildEvent({ id: "joined", creatorId: "user-2", galleryState: "OPEN" });

const limits = (overrides: Partial<UserLimitsResponseDto> = {}): UserLimitsResponseDto => ({
  plan: "FREE",
  limits: { activeEvents: 2 },
  usage: { activeEvents: 2 },
  nextClosingEvent: { id: "party", title: "Nadia turns 30", galleryClosesAt: party.galleryClosesAt! },
  newEvent: {
    plan: "FREE",
    galleryWindowOptions: [3, 7, 14, 30],
    defaultGalleryWindowDays: 14,
    latestDate: "2027-11-01T00:00:00.000Z",
  },
  ...overrides,
});

const run = (data: UserLimitsResponseDto | undefined, hitLimit = false, isReading = false) =>
  renderHook(() => useEventLimit(data, { hitLimit, isReading }), { wrapper: I18nProvider });

beforeEach(() => {
  mockEvents = [party, wedding, joined];
  mockFetching = false;
});

test("has nothing to say while there is room, or no limit", async () => {
  expect((await run(undefined)).result.current).toBeNull();
  expect((await run(limits({ usage: { activeEvents: 1 } }))).result.current).toBeNull();
  expect((await run(limits({ limits: { activeEvents: null } }), true)).result.current).toBeNull();
});

test("says how many events are running and lists them with the soonest close first", async () => {
  const { result } = await run(limits());

  expect(result.current).toMatchObject({
    edge: "Free plan · 2 of 2 running",
    title: "Limit reached.",
    runs: "A free account runs 2 events at a time.",
    frees: "End one now to start a new one, or wait until it closes.",
  });
  // Only events you started count; the one that frees a spot comes first.
  expect(result.current?.events.map((event) => event.id)).toEqual(["party", "wedding"]);
});

test("leaves out an event that ended, whose spot is free already, and says what still counts", async () => {
  const ended = buildEvent({
    id: "ended",
    galleryState: "OPEN",
    deactivatedAt: "2026-11-01T12:00:00.000Z",
    galleryClosesAt: "2026-11-02T23:59:59.999Z",
  });
  mockEvents = [ended, party, wedding];
  const { result } = await run(limits());
  expect(result.current?.edge).toBe("Free plan · 2 of 2 running");
  expect(result.current?.events.map((event) => event.id)).toEqual(["party", "wedding"]);

  mockEvents = [ended, party];
  expect((await run(limits())).result.current?.left).toBe("One event you’re no longer in still counts until it ends.");
});

test("puts the next-closing event first when it is not already first", async () => {
  const { result } = await run(
    limits({
      nextClosingEvent: { id: "wedding", title: "Sam & Jo", galleryClosesAt: wedding.galleryClosesAt! },
    }),
  );

  expect(result.current?.events.map((event) => event.id)).toEqual(["wedding", "party"]);
});

test("reads the numbers from the plan, never from the app", async () => {
  const { result } = await run(
    limits({ limits: { activeEvents: 3 }, usage: { activeEvents: 3 }, nextClosingEvent: null }),
  );

  expect(result.current).toMatchObject({
    edge: "Free plan · 3 of 3 running",
    title: "Limit reached.",
    runs: "A free account runs 3 events at a time.",
    frees: "End one now to start a new one, or wait until it closes.",
  });
  expect(result.current?.events.map((event) => event.id)).toEqual(["party", "wedding"]);
});

test("a plan that runs one event speaks of that one", async () => {
  mockEvents = [party];
  const { result } = await run(limits({ limits: { activeEvents: 1 }, usage: { activeEvents: 1 } }));

  expect(result.current).toMatchObject({
    runs: "A free account runs one event at a time.",
    frees: "End it now to start a new one, or wait until it closes.",
  });
});

test("doesn't offer to end one when none of them is theirs to end", async () => {
  const demoted = buildEvent({ ...party, accessLevel: "PARTICIPANT" });
  mockEvents = [demoted, joined];
  expect((await run(limits())).result.current?.frees).toBe("Once an event ends, a spot opens.");

  mockEvents = [demoted, wedding];
  expect((await run(limits())).result.current?.frees).toMatch(/^End one now/);
  // Until the list has loaded, nobody knows.
  mockEvents = undefined;
  expect((await run(limits())).result.current?.frees).toMatch(/^End one now/);
});

test("over the limit, where ending one isn't enough, doesn't promise a new one", async () => {
  const { result } = await run(limits({ usage: { activeEvents: 3 } }));
  expect(result.current).toMatchObject({
    edge: "Free plan · 3 of 2 running",
    frees: "Once an event ends, a spot opens.",
  });
});

test("believes a refused create over limits read earlier", async () => {
  const { result } = await run(limits({ usage: { activeEvents: 1 } }), true);
  expect(result.current?.edge).toBe("Free plan · 1 of 2 running");
});

test("says how many events you are no longer in still count", async () => {
  expect((await run(limits())).result.current?.left).toBeNull();

  mockEvents = [party, joined];
  expect((await run(limits())).result.current?.left).toBe("One event you’re no longer in still counts until it ends.");
  mockEvents = [joined];
  expect((await run(limits())).result.current?.left).toBe("2 events you’re no longer in still count until they end.");
});

test("counts no left events until both the list and the limits are read", async () => {
  mockEvents = [joined];
  expect((await run(limits(), false, true)).result.current?.left).toBeNull();
  mockFetching = true;
  expect((await run(limits())).result.current?.left).toBeNull();
  mockFetching = false;
  mockEvents = undefined;
  expect((await run(limits())).result.current?.left).toBeNull();
});
