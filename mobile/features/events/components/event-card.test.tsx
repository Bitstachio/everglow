import { formatDate } from "@/lib/format-date";
import { renderWithI18n } from "@/testing/render";
import { fireEvent, screen } from "@testing-library/react-native";
import { buildEvent } from "../testing/fixtures";
import { EventCard } from "./event-card";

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

test("marks an upcoming event only by when it opens and leaves out photos", async () => {
  const event = buildEvent({
    title: "Friday at Sully’s",
    galleryState: "UPCOMING",
    galleryOpensAt: "2026-10-23T21:00:00.000Z",
    photoCount: 0,
    usage: { members: 11, storageBytes: "0" },
  });

  await renderWithI18n(<EventCard event={event} now={NOW} />);

  expect(screen.queryByText("Upcoming")).not.toBeOnTheScreen();
  expect(screen.getByText(/^Opens /)).toBeOnTheScreen();
  expect(screen.getByText("11 people")).toBeOnTheScreen();
  expect(screen.queryByText(/photos?/)).not.toBeOnTheScreen();
});

test("marks a closed event only by when it closed and leaves out photos", async () => {
  const event = buildEvent({
    title: "Lake weekend",
    galleryState: "CLOSED",
    galleryClosesAt: "2026-09-21T00:00:00.000Z",
    deactivatedAt: null,
    photoCount: 40,
    usage: { members: 11, storageBytes: "0" },
  });

  await renderWithI18n(<EventCard event={event} now={NOW} />);

  expect(screen.queryByText("Closed")).not.toBeOnTheScreen();
  expect(screen.getByText(/^Closed /)).toBeOnTheScreen();
  expect(screen.getByText("11 people")).toBeOnTheScreen();
  expect(screen.queryByText(/photos?/)).not.toBeOnTheScreen();
});

test("on the limit screen, shows the calendar day the gallery closes, in pencil", async () => {
  const event = buildEvent({
    title: "Friday at Sully’s",
    galleryState: "UPCOMING",
    galleryOpensAt: "2026-10-23T21:00:00.000Z",
    galleryClosesAt: "2026-11-06T21:00:00.000Z",
  });

  await renderWithI18n(<EventCard event={event} now={NOW} showUntil />);

  const until = screen.getByText(/^Until /);
  expect(until).toHaveTextContent(`Until ${formatDate(event.galleryClosesAt!, NOW)}`);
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

test("shows the description on one line when there is one", async () => {
  const event = buildEvent({ description: "An afternoon with friends" });

  await renderWithI18n(<EventCard event={event} now={NOW} />);

  expect(screen.getByText("An afternoon with friends", { exact: true })).toBeOnTheScreen();
});

test("omits the description line when there is none", async () => {
  const event = buildEvent({ description: null });

  await renderWithI18n(<EventCard event={event} now={NOW} />);

  expect(screen.queryByText("An afternoon with friends")).not.toBeOnTheScreen();
  expect(screen.getByLabelText(/^Weekend meetup, /)).toBeOnTheScreen();
});

test("shows no letter on an event without a cover", async () => {
  await renderWithI18n(<EventCard event={buildEvent({ coverUrl: null })} now={NOW} />);

  expect(screen.queryByText("C")).not.toBeOnTheScreen();
  expect(screen.getByText("Weekend meetup")).toBeOnTheScreen();
});
