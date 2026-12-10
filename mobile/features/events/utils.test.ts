import { buildEvent } from "./testing/fixtures";
import {
  displayFilterDay,
  eventStorageLeftBytes,
  formatEventStorage,
  formatStorageBytes,
  formatFilterDay,
  getAccessLevelLabel,
  inviteUrlForRole,
  resolveEventInvites,
  sortEvents,
} from "./utils";

test.each([
  ["ORGANIZER", "Organizer"],
  ["PARTICIPANT", "Participant"],
  ["VIEWER", "Viewer"],
] as const)("labels access level %s", (level, label) => {
  expect(getAccessLevelLabel(level)).toBe(label);
});

test("resolves invites with a participant fallback", () => {
  const withInvites = buildEvent();
  expect(resolveEventInvites(withInvites)).toEqual(withInvites.invites);
  expect(inviteUrlForRole(withInvites, "VIEWER")).toBe(withInvites.invites[1].invitationUrl);
  expect(resolveEventInvites({ invitationUrl: "https://x/invite/a", invites: [] })).toEqual([
    { accessLevel: "PARTICIPANT", invitationUrl: "https://x/invite/a" },
  ]);
});

test("sorts events by date ascending and descending without mutating input", () => {
  const early = buildEvent({ id: "early", date: "2026-09-10T12:00:00.000Z" });
  const mid = buildEvent({ id: "mid", date: "2026-09-20T15:30:00.000Z" });
  const late = buildEvent({ id: "late", date: "2026-09-30T09:00:00.000Z" });
  const input = [late, early, mid];
  expect(sortEvents(input, "asc").map((event) => event.id)).toEqual(["early", "mid", "late"]);
  expect(sortEvents(input, "desc").map((event) => event.id)).toEqual(["late", "mid", "early"]);
  expect(input.map((event) => event.id)).toEqual(["late", "early", "mid"]);
});

test("formats filter days for storage and display", () => {
  expect(formatFilterDay(new Date(2026, 8, 15))).toBe("2026-09-15");
  expect(displayFilterDay(null)).toBe("Select date");
  expect(displayFilterDay("2026-09-15", new Date(2026, 8, 1))).toBe("Tue, 15 Sep");
  expect(displayFilterDay("2025-09-15", new Date(2026, 8, 1))).toBe("Mon, 15 Sep 2025");
});

test.each([
  [0, "0 B"],
  [512, "512 B"],
  [300 * 1024 * 1024, "300 MB"],
  [1.2 * 1024 ** 3, "1.2 GB"],
  [3 * 1024 ** 3, "3 GB"],
  [-5, "0 B"],
])("formats %d bytes as %s", (bytes, label) => {
  expect(formatStorageBytes(bytes)).toBe(label);
});

test("describes the gallery's storage against its limit, or alone without one", () => {
  const usage = { members: 1, storageBytes: String(1.2 * 1024 ** 3) };
  expect(formatEventStorage(buildEvent({ usage }))).toBe("1.2 GB of 3 GB used");
  expect(formatEventStorage(buildEvent({ usage, limits: { members: null, storageBytes: null } }))).toBe("1.2 GB used");
});

test("works out the storage left, never below zero, and null without a limit", () => {
  const limits = { members: 30, storageBytes: "1000" };
  expect(eventStorageLeftBytes(buildEvent({ limits, usage: { members: 1, storageBytes: "400" } }))).toBe(600);
  expect(eventStorageLeftBytes(buildEvent({ limits, usage: { members: 1, storageBytes: "1200" } }))).toBe(0);
  expect(eventStorageLeftBytes(buildEvent({ limits: { members: null, storageBytes: null } }))).toBeNull();
});

test("rounds space used down, so a nearly full roll never reads as full", () => {
  const used = 3 * 1024 ** 3 - 6 * 1024 ** 2;
  expect(formatStorageBytes(used)).toBe("3 GB");
  expect(formatStorageBytes(used, { roundDown: true })).toBe("2.9 GB");
  expect(formatEventStorage(buildEvent({ usage: { members: 1, storageBytes: String(used) } }))).toBe(
    "2.9 GB of 3 GB used",
  );
});
