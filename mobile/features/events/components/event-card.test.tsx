import { MaxTextScale } from "@/constants/text-scale";
import { renderWithI18n } from "@/testing/render";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { Dimensions } from "react-native";
import { buildEvent } from "../testing/fixtures";
import { addToQueue, clearUploadQueues, removeFromQueue, retryQueue, type UploadItem } from "../lib/upload-queue";
import { EventCard } from "./event-card";

const mockUpload = jest.fn();
jest.mock("../api/upload-event-photos", () => ({ uploadEventPhotos: (...args: unknown[]) => mockUpload(...args) }));
jest.mock("../lib/upload-queue-storage", () => ({
  persistUploadQueues: jest.fn(),
  restoreUploadQueues: () => new Map(),
  releaseUploadFile: jest.fn(),
  removeUploadStorage: jest.fn(),
}));
let mockConnectionListener: ((state: { isConnected: boolean }) => void) | null = null;
jest.mock("@react-native-community/netinfo", () => ({
  addEventListener: (listener: (state: { isConnected: boolean }) => void) => {
    mockConnectionListener = listener;
    return () => undefined;
  },
  fetch: async () => ({ isConnected: true, isInternetReachable: true }),
}));

const NOW = new Date("2026-10-16T12:00:00.000Z");

test("shows an open event's status, organizer role, timing, counts, and opens on press", async () => {
  const onPress = jest.fn();
  const event = buildEvent({
    title: "Sam & Jo’s wedding",
    galleryState: "OPEN",
    galleryClosesAt: "2026-10-16T17:42:00.000Z",
    photoCount: 12,
    usage: { members: 24, storageBytes: "0" },
  });

  await renderWithI18n(<EventCard event={event} onPress={onPress} now={NOW} />);

  expect(screen.getByText("Open")).toBeOnTheScreen();
  expect(screen.getByText("Sam & Jo’s wedding")).toBeOnTheScreen();
  expect(screen.getByText("Organizer")).toBeOnTheScreen();
  expect(screen.getByText("5h 42m left")).toBeOnTheScreen();
  expect(screen.getByText("12 photos · 24 people")).toBeOnTheScreen();

  fireEvent.press(screen.getByLabelText("Sam & Jo’s wedding, 5h 42m left"));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("shows Participant for a participant and Viewer for a viewer", async () => {
  await renderWithI18n(<EventCard event={buildEvent({ title: "Friday", accessLevel: "PARTICIPANT" })} now={NOW} />);
  expect(screen.getByText("Participant")).toBeOnTheScreen();

  await renderWithI18n(<EventCard event={buildEvent({ title: "Saturday", accessLevel: "VIEWER" })} now={NOW} />);
  expect(screen.getByText("Viewer")).toBeOnTheScreen();
});

test("marks an upcoming event with when it opens and leaves out photos", async () => {
  const event = buildEvent({
    title: "Friday at Sully’s",
    galleryState: "UPCOMING",
    date: "2026-10-23",
    timezone: "America/Halifax",
    galleryOpensAt: "2026-10-23T03:00:00.000Z",
    photoCount: 0,
    usage: { members: 11, storageBytes: "0" },
  });

  await renderWithI18n(<EventCard event={event} now={NOW} />);

  expect(screen.getByText("Upcoming")).toBeOnTheScreen();
  expect(screen.getByText("Opens Fri, 23 Oct")).toBeOnTheScreen();
  expect(screen.getByText("11 people")).toBeOnTheScreen();
  expect(screen.queryByText(/photos?/)).not.toBeOnTheScreen();
});

test("marks a closed event and leaves out photos", async () => {
  const event = buildEvent({
    title: "Lake weekend",
    galleryState: "CLOSED",
    timezone: "America/Vancouver",
    galleryClosesAt: "2026-09-21T06:59:59.999Z",
    deactivatedAt: null,
    photoCount: 40,
    usage: { members: 11, storageBytes: "0" },
  });

  await renderWithI18n(<EventCard event={event} now={NOW} />);

  expect(screen.getByText("Closed")).toBeOnTheScreen();
  expect(screen.getByText("Closed Sun, 20 Sep")).toBeOnTheScreen();
  expect(screen.getByText("11 people")).toBeOnTheScreen();
  expect(screen.queryByText(/photos?/)).not.toBeOnTheScreen();
});

test("says On hold, not Open, while Everglow reviews an event", async () => {
  const event = buildEvent({
    title: "Rooftop dinner",
    status: "UNDER_REVIEW",
    galleryState: "OPEN",
    // Its last day: nothing can be added, so no hours are counted.
    galleryClosesAt: "2026-10-16T17:42:00.000Z",
    timezone: "America/Halifax",
    photoCount: 41,
    usage: { members: 12, storageBytes: "0" },
  });

  await renderWithI18n(<EventCard event={event} now={NOW} />);

  expect(screen.getByText("On hold")).toBeOnTheScreen();
  expect(screen.queryByText("Open")).not.toBeOnTheScreen();
  expect(screen.getByText("41 photos · 12 people")).toBeOnTheScreen();
  expect(screen.getByLabelText("Rooftop dinner, On hold, Until Fri, 16 Oct")).toBeOnTheScreen();
});

test("says Suspended and leaves out photos, which are hidden", async () => {
  const event = buildEvent({
    title: "Cabin weekend",
    status: "SUSPENDED",
    galleryState: "OPEN",
    galleryClosesAt: "2026-11-06T02:59:59.999Z",
    timezone: "America/Halifax",
    photoCount: 0,
    usage: { members: 12, storageBytes: "0" },
  });

  await renderWithI18n(<EventCard event={event} now={NOW} />);

  expect(screen.getByText("Suspended")).toBeOnTheScreen();
  expect(screen.queryByText("Open")).not.toBeOnTheScreen();
  expect(screen.getByText("12 people")).toBeOnTheScreen();
  expect(screen.getByLabelText("Cabin weekend, Suspended, Until Thu, 5 Nov")).toBeOnTheScreen();
});

test("on the limit screen, shows the calendar day the gallery closes, in pencil", async () => {
  const event = buildEvent({
    title: "Friday at Sully’s",
    galleryState: "UPCOMING",
    timezone: "America/Vancouver",
    galleryOpensAt: "2026-10-23T07:00:00.000Z",
    galleryClosesAt: "2026-11-06T06:59:59.999Z",
  });

  await renderWithI18n(<EventCard event={event} now={NOW} showUntil />);

  const until = screen.getByText(/^Until /);
  expect(until).toHaveTextContent("Until Thu, 5 Nov");
  expect(until).not.toHaveTextContent(/\d{2}:\d{2}/);
  expect(until.props.className).toContain("text-pencil");
  expect(screen.queryByText(/^Opens /)).not.toBeOnTheScreen();
});

test("says when the list was loaded in place of the timing, offline", async () => {
  const event = buildEvent({
    title: "Nadia turns 30",
    galleryState: "OPEN",
    galleryClosesAt: "2026-10-16T17:42:00.000Z",
    usage: { members: 18, storageBytes: "0" },
  });

  await renderWithI18n(<EventCard event={event} now={NOW} savedAt="21:40" />);

  expect(screen.getByText("as of 21:40")).toBeOnTheScreen();
  expect(screen.queryByText("5h 42m left")).not.toBeOnTheScreen();
});

test("gives a long name a second line", async () => {
  await renderWithI18n(<EventCard event={buildEvent({ title: "Sofia & Jonas’ wedding weekend" })} now={NOW} />);
  expect(screen.getByText("Sofia & Jonas’ wedding weekend")).toHaveProp("numberOfLines", 2);
});

describe("a long word beside the badge", () => {
  const usual = Dimensions.get("window");
  afterEach(() => act(async () => Dimensions.set({ window: usual })));

  test.each([
    { width: 360, fontScale: 1, above: false },
    { width: 390, fontScale: 1, above: false },
    { width: 360, fontScale: 1.12, above: true },
    { width: 390, fontScale: 1.35, above: true },
    { width: 360, fontScale: 2, above: true },
  ])("at $width and text $fontScale the badge is above the name: $above", async ({ width, fontScale, above }) => {
    await act(async () => Dimensions.set({ window: { ...usual, width, fontScale } }));
    await renderWithI18n(<EventCard event={buildEvent({ title: "Neighbourhood barbecue" })} now={NOW} />);
    const row = screen.getByText("Neighbourhood barbecue").parent;
    expect(row).toHaveProp("className", expect.stringContaining(above ? "flex-col-reverse" : "flex-row"));
  });
});

test("leaves the description to the event's page", async () => {
  const event = buildEvent({ description: "An afternoon with friends" });

  await renderWithI18n(<EventCard event={event} now={NOW} />);

  expect(screen.queryByText("An afternoon with friends")).not.toBeOnTheScreen();
});

test("shows no letter on an event without a cover", async () => {
  await renderWithI18n(<EventCard event={buildEvent({ coverUrl: null })} now={NOW} />);

  expect(screen.queryByText("C")).not.toBeOnTheScreen();
  expect(screen.getByText("Weekend meetup")).toBeOnTheScreen();
});

test("names the event's own days to people anywhere", async () => {
  // Open for a week from 12 October in Vancouver: its last minute is already the 19th further east.
  const event = buildEvent({
    galleryState: "OPEN",
    date: "2026-10-12",
    timezone: "America/Vancouver",
    galleryOpensAt: "2026-10-12T07:00:00.000Z",
    galleryClosesAt: "2026-10-19T06:59:59.999Z",
  });

  await renderWithI18n(<EventCard event={event} now={NOW} />);

  expect(screen.getByText("Until Sun, 18 Oct")).toBeOnTheScreen();
});

const waitingItem = (key: string, status: UploadItem["status"] = { kind: "waiting" }): UploadItem => ({
  key,
  name: key,
  uri: `file://${key}.jpg`,
  contentType: "image/jpeg",
  sizeBytes: 100,
  status,
});

describe("photos picked for the event that aren't in it", () => {
  const event = buildEvent({ title: "Lake weekend", galleryState: "OPEN", photoCount: 12 });
  const pick = (...items: UploadItem[]) => act(async () => addToQueue(event.id, items, async () => undefined));

  beforeEach(() => {
    mockUpload.mockReset().mockReturnValue(new Promise(() => {}));
  });
  afterEach(() =>
    act(async () => {
      mockConnectionListener?.({ isConnected: true });
      clearUploadQueues();
    }),
  );

  test("says nothing with none waiting, or while they are uploading", async () => {
    await renderWithI18n(<EventCard event={event} now={NOW} />);
    expect(screen.queryByText(/not uploaded/)).not.toBeOnTheScreen();
    await pick(waitingItem("a"));
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/not uploaded/)).not.toBeOnTheScreen();
  });

  test("counts those that didn't take, for a screen reader too, until they are in the event", async () => {
    mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
      onFile(0, { kind: "failed", reason: "refused" });
      onFile(1, { kind: "failed", reason: "refused" });
    });
    await renderWithI18n(<EventCard event={event} now={NOW} savedAt="21:40" />);
    await pick(waitingItem("a"), waitingItem("b"));
    expect(screen.getByText("2 photos not uploaded")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Lake weekend, as of 21:40" })).toHaveAccessibilityValue({
      text: "2 photos not uploaded",
    });
    await act(async () => removeFromQueue(event.id, "a"));
    expect(screen.getByText("1 photo not uploaded")).toBeOnTheScreen();
    await act(async () => retryQueue(event.id));
    expect(screen.queryByText(/not uploaded/)).not.toBeOnTheScreen();
  });

  test("counts those waiting for a connection, also on the limit screen", async () => {
    await renderWithI18n(<EventCard event={event} now={NOW} showUntil />);
    await act(async () => mockConnectionListener?.({ isConnected: false }));
    await pick(waitingItem("a"));
    expect(screen.getByText("1 photo not uploaded")).toBeOnTheScreen();
    await act(async () => mockConnectionListener?.({ isConnected: true }));
    expect(screen.queryByText(/not uploaded/)).not.toBeOnTheScreen();
  });

  test("says nothing on a closed event, which has no uploads to open", async () => {
    await act(async () => mockConnectionListener?.({ isConnected: false }));
    await pick(waitingItem("a"));
    await renderWithI18n(<EventCard event={{ ...event, galleryState: "CLOSED" }} now={NOW} />);
    expect(screen.queryByText(/not uploaded/)).not.toBeOnTheScreen();
  });
});

test("an event an organizer ended doesn't say Open, and still counts down to when its photos go", async () => {
  const event = buildEvent({
    title: "Weekend",
    deactivatedAt: new Date(NOW.getTime() - 60_000).toISOString(),
    galleryClosesAt: new Date(NOW.getTime() + 5.5 * 60 * 60 * 1000).toISOString(),
  });
  await renderWithI18n(<EventCard event={event} now={NOW} />);

  expect(screen.getByText("Ended")).toBeOnTheScreen();
  expect(screen.queryByText("Open")).toBeNull();
  expect(screen.getByRole("button", { name: "Weekend, Ended, 5h 30m left" })).toBeOnTheScreen();
});

test("the name and the status share a line, so both stop growing with the phone's text size", async () => {
  await renderWithI18n(<EventCard event={buildEvent({ title: "Weekend" })} now={NOW} />);

  expect(screen.getByText("Weekend")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
  expect(screen.getByText("Open")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
});
