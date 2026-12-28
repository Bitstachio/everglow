import { buildEvent } from "../testing/fixtures";
import {
  closedOn,
  hasEnded,
  inviteAccessLevel,
  inviteCount,
  inviteState,
  inviteUrl,
  neverOpened,
} from "./invite-status";

test("each envelope carries the invite for its access level", () => {
  const event = buildEvent();
  expect(inviteUrl(event, "participant")).toBe("https://everglow.social/join/weekend");
  expect(inviteUrl(event, "viewer")).toBe("https://everglow.social/join/weekend-viewer");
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

test("an event an organizer ended lets no one in, while its photos stay for a last day", () => {
  const ended = buildEvent({ deactivatedAt: "2026-09-20T10:00:00.000Z" });
  expect(hasEnded(ended)).toBe(true);
  expect(inviteState(ended)).toBe("ended");
  expect(inviteState({ ...ended, status: "SUSPENDED" })).toBe("suspended");
  expect(hasEnded({ ...ended, galleryState: "CLOSED" })).toBe(false);
  expect(inviteState({ ...ended, galleryState: "CLOSED" })).toBe("closed");
});

test("a closed roll closed when its photos went, not when an organizer ended it the day before", () => {
  const event = buildEvent({ galleryClosesAt: "2026-09-21T10:00:00.000Z" });
  expect(closedOn(event)).toBe("2026-09-21T10:00:00.000Z");
  const endedBefore = { ...event, deactivatedAt: "2026-09-20T10:00:00.000Z" };
  expect(closedOn(endedBefore)).toBe("2026-09-21T10:00:00.000Z");
  expect(closedOn({ ...event, galleryClosesAt: null })).toBe(event.updatedAt);
});

test("counts the envelopes the API listed an invite for, leaving out any other role", () => {
  expect(inviteCount(buildEvent())).toBe(2);
  expect(
    inviteCount(buildEvent({ invites: [{ accessLevel: "VIEWER", invitationUrl: "https://everglow.social/join/v" }] })),
  ).toBe(1);
  expect(inviteCount(buildEvent({ invites: [] }))).toBe(0);
});

test("only an event ended before the day it was set for never opened", () => {
  const galleryOpensAt = "2026-10-10T04:00:00.000Z";
  expect(neverOpened({ galleryOpensAt, galleryClosesAt: "2026-09-24T19:00:00.000Z" })).toBe(true);
  expect(neverOpened({ galleryOpensAt, galleryClosesAt: "2026-10-10T04:00:01.000Z" })).toBe(false);
  expect(neverOpened({ galleryOpensAt, galleryClosesAt: null })).toBe(false);
});
