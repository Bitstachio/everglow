import { extractInvitationToken, findInvite, firstName, routeForIncomingLink } from "./invite";

const CODE = "0b9f6c1e-7f5a-4c1d-9d0e-3a4b5c6d7e8f";
const LINK = `https://everglow.social/join?code=${CODE}`;

// The same two lists as in api/src/events/events.invitation.spec.ts: change them together.
const INVITES: [string, string][] = [
  ["the code alone", `  ${CODE}  `],
  ["a link as the API makes them", LINK],
  ["a link without a scheme and with more in its query", `everglow.social/join/?a=b&code=${CODE}&c=d#top`],
  ["an older link", `https://everglow.social/join/${CODE}`],
  [
    "an older link with a slash, a query or a fragment after it",
    `https://everglow.social/join/${CODE}/?utm_source=x#top`,
  ],
  ["a link on the old domain", `https://events.everglow.app/invite/${CODE}`],
  ["a link on the old domain without a scheme", `events.everglow.app/invite/${CODE}/`],
  ["a link on a test server", `http://localhost:3000/join?code=${CODE}`],
  ["the app's own scheme", `everglowmobile://join/${CODE}`],
  ["the message the app shares", `Join Sam & Jo’s wedding on Everglow. Everyone’s photos go in one place.\n${LINK}`],
  ["a message with words after the link", `${LINK} see you Saturday`],
  ["a link that ends a sentence", `Join here: ${LINK}.`],
  ["a link in brackets", `Photos go here (${LINK})`],
];
const NOT_INVITES: [string, string][] = [
  ["words", "hello there"],
  ["one word", "hello"],
  ["a menu", "https://menu.example.com/table/4"],
  ["another app's invite", "https://chat.example.com/invite/abc123"],
  ["a Wi-Fi code", "WIFI:S:Barn;T:WPA;P:dance/floor;;"],
  ["a link that was cut off", "https://everglow.social/join?code=0b9f6c1e-7f5a"],
  ["a link without a code", "https://everglow.social/join"],
  ["a slash", "/"],
];

describe("extractInvitationToken", () => {
  test.each(INVITES)("reads %s", (_, input) => {
    expect(extractInvitationToken(input)).toBe(CODE);
  });

  test.each(NOT_INVITES)("finds no invite in %s", (_, input) => {
    expect(extractInvitationToken(input)).toBeNull();
  });
});

describe("findInvite", () => {
  test.each([
    ["a link", `  ${LINK}  `, LINK],
    ["the code alone", CODE, CODE],
    [
      "the message the app shares",
      `Join Sam & Jo’s wedding on Everglow. Everyone’s photos go in one place.\n${LINK}`,
      LINK,
    ],
  ])("offers %s without what is around it", (_, text, invite) => {
    expect(findInvite(text)).toBe(invite);
  });

  test.each([["nothing", "  "], ...NOT_INVITES])("offers nothing for %s", (_, text) => {
    expect(findInvite(text)).toBeNull();
  });
});

describe("firstName", () => {
  test("names the organizer by their first name", () => {
    expect(firstName("Sam Rivera")).toBe("Sam");
    expect(firstName("  Jo  ")).toBe("Jo");
  });
});

describe("routeForIncomingLink", () => {
  test.each([
    ["everglowmobile://join/k8Qm2", "/join/k8Qm2"],
    ["everglowmobile://invite/k8Qm2", "/join/k8Qm2"],
    ["everglowmobile:///invite/k8Qm2/", "/join/k8Qm2"],
    ["/invite/k8Qm2", "/join/k8Qm2"],
    ["/join/k8Qm2?utm_source=x", "/join/k8Qm2"],
    ["https://events.everglow.app/invite/k8Qm2", "/join/k8Qm2"],
    ["https://everglow.social/join/k8Qm2", "/join/k8Qm2"],
    ["https://everglow.social/join?code=k8Qm2", "/join/k8Qm2"],
    ["/join?code=k8Qm2", "/join/k8Qm2"],
    ["https://everglow.social/join?code=k8Qm2.", "/join/k8Qm2"],
  ])("sends %s to the envelope", (path, route) => {
    expect(routeForIncomingLink(path)).toBe(route);
  });

  test.each([
    "everglowmobile://design-kit",
    "/events/roll-1",
    "everglowmobile://example.auth0.com/ios/com.example/callback?code=abc",
    "/join",
    "/join/k8Qm2/extra",
  ])("leaves %s alone", (path) => {
    expect(routeForIncomingLink(path)).toBe(path);
  });

  test.each([`everglowmobile://events/roll-1?${"a&".repeat(1100)}`, `/join/${"a".repeat(2100)}`])(
    "sends a link that is too long to be ours Home",
    (path) => {
      expect(routeForIncomingLink(path)).toBe("/");
    },
  );

  test("opens an invite with a long query", () => {
    expect(routeForIncomingLink(`https://everglow.social/join/k8Qm2?utm_source=${"a".repeat(2100)}`)).toBe(
      "/join/k8Qm2",
    );
  });
});
