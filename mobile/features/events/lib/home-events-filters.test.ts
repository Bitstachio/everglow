import { buildEvent } from "../testing/fixtures";
import {
  DEFAULT_HOME_EVENTS_FILTERS,
  filterHomeEvents,
  hasActiveHomeEventsFilters,
  sortHomeEventGroups,
  toggleHomeEventsFilterValue,
} from "./home-events-filters";

test("empty filters are inactive; status or role turn them on", () => {
  expect(hasActiveHomeEventsFilters(DEFAULT_HOME_EVENTS_FILTERS)).toBe(false);
  expect(hasActiveHomeEventsFilters({ ...DEFAULT_HOME_EVENTS_FILTERS, sortDirection: "desc" })).toBe(false);
  expect(hasActiveHomeEventsFilters({ ...DEFAULT_HOME_EVENTS_FILTERS, statuses: ["OPEN"] })).toBe(true);
  expect(hasActiveHomeEventsFilters({ ...DEFAULT_HOME_EVENTS_FILTERS, roles: ["ORGANIZER"] })).toBe(true);
});

test("toggle adds and removes a filter value", () => {
  expect(toggleHomeEventsFilterValue(["OPEN"], "CLOSED")).toEqual(["OPEN", "CLOSED"]);
  expect(toggleHomeEventsFilterValue(["OPEN", "CLOSED"], "OPEN")).toEqual(["CLOSED"]);
});

test("filters by status and role", () => {
  const openOrganizer = buildEvent({
    id: "open-organizer",
    galleryState: "OPEN",
    accessLevel: "ORGANIZER",
    date: "2026-06-01T12:00:00.000Z",
  });
  const upcomingParticipant = buildEvent({
    id: "up-participant",
    galleryState: "UPCOMING",
    accessLevel: "PARTICIPANT",
    date: "2026-07-01T12:00:00.000Z",
  });
  const closedViewer = buildEvent({
    id: "closed-viewer",
    galleryState: "CLOSED",
    accessLevel: "VIEWER",
    date: "2026-05-01T12:00:00.000Z",
  });
  const events = [openOrganizer, upcomingParticipant, closedViewer];

  expect(filterHomeEvents(events, DEFAULT_HOME_EVENTS_FILTERS)).toEqual(events);
  expect(filterHomeEvents(events, { ...DEFAULT_HOME_EVENTS_FILTERS, statuses: ["OPEN"] }).map((e) => e.id)).toEqual([
    "open-organizer",
  ]);
  expect(
    filterHomeEvents(events, { ...DEFAULT_HOME_EVENTS_FILTERS, roles: ["PARTICIPANT", "VIEWER"] }).map((e) => e.id),
  ).toEqual(["up-participant", "closed-viewer"]);
});

test("an event that ended is with the closed ones, also while its photos are still there", () => {
  const ended = buildEvent({ id: "ended", galleryState: "OPEN", deactivatedAt: "2026-06-01T12:00:00.000Z" });
  const open = buildEvent({ id: "open", galleryState: "OPEN" });
  const closed = buildEvent({ id: "closed", galleryState: "CLOSED" });
  const only = (status: "OPEN" | "CLOSED") =>
    filterHomeEvents([ended, open, closed], { ...DEFAULT_HOME_EVENTS_FILTERS, statuses: [status] }).map((e) => e.id);
  expect(only("OPEN")).toEqual(["open"]);
  expect(only("CLOSED")).toEqual(["ended", "closed"]);
});

test("sorts each gallery-state group by event date", () => {
  const early = buildEvent({ id: "early", date: "2026-01-01T00:00:00.000Z", galleryState: "OPEN" });
  const late = buildEvent({ id: "late", date: "2026-12-01T00:00:00.000Z", galleryState: "OPEN" });
  const groups = { live: [late, early], upcoming: [], closed: [] };

  expect(sortHomeEventGroups(groups, "asc").live.map((e) => e.id)).toEqual(["early", "late"]);
  expect(sortHomeEventGroups(groups, "desc").live.map((e) => e.id)).toEqual(["late", "early"]);
});
