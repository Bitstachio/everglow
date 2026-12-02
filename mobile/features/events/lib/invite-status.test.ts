import { buildEvent } from "../testing/fixtures";
import { closedOn, inviteAccessLevel, inviteCount, inviteState, inviteUrl } from "./invite-status";

test("each envelope carries the invite for its access level", () => {
  const event = buildEvent();
  expect(inviteUrl(event, "participant")).toBe("https://events.everglow.app/invite/weekend");
  expect(inviteUrl(event, "viewer")).toBe("https://events.everglow.app/invite/weekend-viewer");
  expect(inviteAccessLevel("participant")).toBe("PARTICIPANT");
  expect(inviteAccessLevel("viewer")).toBe("VIEWER");
});

test("an envelope has no link when the API listed no invites", () => {
  expect(inviteUrl(buildEvent({ invites: [] }), "participant")).toBeNull();
});

test("an envelope admits people only while the roll is open and in good standing", () => {
  expect(inviteState(buildEvent())).toBe("open");
  expect(inviteState(buildEvent({ galleryState: "UPCOMING" }))).toBe("open");
  expect(inviteState(buildEvent({ status: "UNDER_REVIEW" }))).toBe("onHold");
  expect(inviteState(buildEvent({ status: "SUSPENDED" }))).toBe("suspended");
  expect(inviteState(buildEvent({ galleryState: "CLOSED", status: "UNDER_REVIEW" }))).toBe("closed");
});

test("a closed roll closed when an organizer cut it, or when its window ran out", () => {
  const event = buildEvent({ galleryClosesAt: "2026-09-21T10:00:00.000Z" });
  expect(closedOn(event)).toBe("2026-09-21T10:00:00.000Z");
  expect(closedOn({ ...event, deactivatedAt: "2026-09-15T10:00:00.000Z" })).toBe("2026-09-15T10:00:00.000Z");
  expect(closedOn({ ...event, galleryClosesAt: null })).toBe(event.updatedAt);
});

test("counts the envelopes the API listed an invite for, leaving out any other role", () => {
  expect(inviteCount(buildEvent())).toBe(2);
  expect(
    inviteCount(buildEvent({ invites: [{ accessLevel: "VIEWER", invitationUrl: "https://events.everglow.app/v" }] })),
  ).toBe(1);
  expect(inviteCount(buildEvent({ invites: [] }))).toBe(0);
});
